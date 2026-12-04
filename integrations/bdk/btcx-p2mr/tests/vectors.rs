use bitcoin::consensus::encode::deserialize_hex;
use bitcoin::hashes::{sha256, Hash};
use bitcoin::sighash::TapSighashType;
use bitcoin::{absolute, transaction, Amount, OutPoint, ScriptBuf, Sequence, Transaction, TxIn, TxOut, Txid, Witness};
use btcx_p2mr::*;
use std::str::FromStr;

fn vectors() -> serde_json::Value {
    let p = concat!(env!("CARGO_MANIFEST_DIR"), "/../../vectors/btcx-wallet-vectors.json");
    serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap()
}

fn sha(b: &[u8]) -> String {
    sha256::Hash::hash(b).to_string()
}

fn algo(s: &str) -> Algo {
    match s {
        "mldsa44" => Algo::MlDsa44,
        _ => Algo::MlDsa87,
    }
}

/// Values pinned in core/src/test/pqc_tests.cpp: seed 00..1f, message 80..9f.
#[test]
fn core_pinned_keys_and_deterministic_signatures() {
    let seed: [u8; 32] = core::array::from_fn(|i| i as u8);
    let msg: Vec<u8> = (0x80..0xa0).collect();
    for (a, xi, pk, sig) in [
        (Algo::MlDsa44, "8da4d6d8235ee02f93caa037f40f9bb7e6a8a90e7bbee8002dfc6e147e978720",
         "8ae36f0a3fab403b12de1be0a35a7065bc4ad8987e618e77d960fec4606406dd",
         "2aa42b5d1a8f9d6e40af42615c52099662a5962faf3a71de9048d03c93c67276"),
        (Algo::MlDsa87, "ea1f8c8a09ea850f318890b1d658f9f14966050d433166dbf7d605ae6436c39f",
         "00e9215a40ed3ee3a51503fcd62b229162c4a7623916a14fbc49a815bdcd85ab",
         "542f42d04a1cbb042a154187876e1c4baa3e323bd06e0cdd7bc1f1bc05618d17"),
    ] {
        assert_eq!(hex::encode(expand_seed(a, &seed)), xi);
        let k = PqKey::from_seed(a, seed);
        assert_eq!(k.pubkey.len(), a.pubkey_size());
        assert_eq!(sha(&k.pubkey), pk);
        let s = k.sign(&msg).unwrap();
        assert_eq!(s.len(), a.signature_size());
        assert_eq!(sha(&s), sig, "signature must be byte-identical to Bitcoin Core's");
        assert!(pq_verify(&k.pubkey, &s, &msg));
        assert!(!pq_verify(&k.pubkey, &s, &[0u8; 32]));
    }
}

#[test]
fn single_key_vectors() {
    let v = vectors();
    for c in v["single_key"].as_array().unwrap() {
        let a = algo(c["algorithm"].as_str().unwrap());
        let p: Vec<u32> = c["path"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as u32).collect();
        let root = hex::decode(c["root_seed"].as_str().unwrap()).unwrap();
        let seed = pq_hd_seed(&root, a, p[0], p[1], p[2]).unwrap();
        assert_eq!(hex::encode(seed), c["pq_seed"].as_str().unwrap());
        let k = PqKey::from_seed(a, seed);
        assert_eq!(sha(&k.pubkey), c["pubkey_sha256"].as_str().unwrap());
        let t = SingleKeyP2mr::with_algo(a, &k.pubkey).unwrap();
        assert_eq!(c["algorithm_id"].as_u64().unwrap() as u8, a.id());
        assert_eq!(hex::encode(&t.leaf_script.as_bytes()[..4]), c["leaf_script_prefix"].as_str().unwrap());
        assert_eq!(sha(t.leaf_script.as_bytes()), c["leaf_script_sha256"].as_str().unwrap());
        assert_eq!(parse_key_element(&t.leaf_script.as_bytes()[3..t.leaf_script.len() - 1]).unwrap(), (a, &k.pubkey[..]));
        assert_eq!(t.leaf_hash.to_string(), c["leaf_hash"].as_str().unwrap());
        assert_eq!(hex::encode(t.padding_script.as_bytes()), c["padding_script"].as_str().unwrap());
        assert_eq!(hex::encode(t.merkle_root), c["merkle_root"].as_str().unwrap());
        assert_eq!(hex::encode(t.control_block.clone()), c["control_block"].as_str().unwrap());
        assert_eq!(t.address(&BTCXTEST), c["address_btcxtest"].as_str().unwrap());
        assert_eq!(t.address(&BTCX_REGTEST), c["address_regtest"].as_str().unwrap());
        assert_eq!(address_to_script(&t.address(&BTCXTEST), &BTCXTEST).unwrap(), t.script_pubkey);
        assert!(address_to_script(&t.address(&BTCXTEST), &BTCX_REGTEST).is_err());
    }
}

#[test]
fn key_elements() {
    let k = PqKey::from_seed(Algo::MlDsa44, [0u8; 32]);
    let e = key_element(Algo::MlDsa44, &k.pubkey).unwrap();
    assert_eq!(e[0], 0x01);
    assert!(key_element(Algo::MlDsa87, &k.pubkey).is_err());
    let mut wrong = e.clone();
    wrong[0] = 0x02;
    assert_eq!(parse_key_element(&wrong), Err(Error::BadKeyElement));
    wrong[0] = 0x7f;
    assert_eq!(parse_key_element(&wrong), Err(Error::UnknownAlgorithm(0x7f)));
    assert_eq!(parse_key_element(&[]), Err(Error::BadKeyElement));
}

#[test]
fn network_constants() {
    let v = vectors();
    assert_eq!(BTCXTEST.genesis, v["network"]["genesis"].as_str().unwrap());
    assert_eq!(BTCXTEST.signet_challenge, v["network"]["signet_challenge"].as_str().unwrap());
    assert_eq!(BTCXTEST.p2mr_height as u64, v["network"]["p2mr_height"].as_u64().unwrap());
}

#[test]
fn sighash_vectors() {
    let v = vectors();
    for c in v["sighash"].as_array().unwrap() {
        let tx = Transaction {
            version: transaction::Version(c["tx"]["version"].as_i64().unwrap() as i32),
            lock_time: absolute::LockTime::from_consensus(c["tx"]["locktime"].as_u64().unwrap() as u32),
            input: c["tx"]["vin"].as_array().unwrap().iter().map(|i| TxIn {
                previous_output: OutPoint { txid: Txid::from_str(i["txid"].as_str().unwrap()).unwrap(), vout: i["vout"].as_u64().unwrap() as u32 },
                script_sig: ScriptBuf::new(),
                sequence: Sequence(i["sequence"].as_u64().unwrap() as u32),
                witness: Witness::new(),
            }).collect(),
            output: c["tx"]["vout"].as_array().unwrap().iter().map(|o| TxOut {
                value: Amount::from_sat(o["value"].as_u64().unwrap()),
                script_pubkey: ScriptBuf::from_hex(o["script_pubkey"].as_str().unwrap()).unwrap(),
            }).collect(),
        };
        let spent: Vec<TxOut> = c["spent"].as_array().unwrap().iter().map(|o| TxOut {
            value: Amount::from_sat(o["value"].as_u64().unwrap()),
            script_pubkey: ScriptBuf::from_hex(o["script_pubkey"].as_str().unwrap()).unwrap(),
        }).collect();
        let ty = TapSighashType::from_consensus_u8(c["hash_type"].as_u64().unwrap() as u8).unwrap();
        let lh = bitcoin::taproot::TapLeafHash::from_str(c["leaf_hash"].as_str().unwrap()).unwrap();
        let got = sighash(&tx, c["index"].as_u64().unwrap() as usize, &spent, lh, ty).unwrap();
        assert_eq!(hex::encode(got), c["sighash"].as_str().unwrap());
    }
}

#[test]
fn sign_round_trip() {
    let k = PqKey::from_seed(Algo::MlDsa87, pq_hd_seed(&[0u8; 64], Algo::MlDsa87, 0, 0, 0).unwrap());
    let t = SingleKeyP2mr::new(&k.pubkey).unwrap();
    let prev = vec![TxOut { value: Amount::from_sat(100_000), script_pubkey: t.script_pubkey.clone() }];
    let mut tx = Transaction {
        version: transaction::Version::TWO,
        lock_time: absolute::LockTime::ZERO,
        input: vec![TxIn { previous_output: OutPoint::null(), script_sig: ScriptBuf::new(), sequence: Sequence::ENABLE_RBF_NO_LOCKTIME, witness: Witness::new() }],
        output: vec![TxOut { value: Amount::from_sat(90_000), script_pubkey: t.script_pubkey.clone() }],
    };
    sign_input(&mut tx, 0, &prev, &k, TapSighashType::Default).unwrap();
    let w: Vec<&[u8]> = tx.input[0].witness.iter().collect();
    assert_eq!(w.len(), 3);
    assert_eq!(w[2][0], 0xc3);
    let msg = sighash(&tx, 0, &prev, t.leaf_hash, TapSighashType::Default).unwrap();
    assert!(pq_verify(&k.pubkey, w[0], &msg));
    let hex = bitcoin::consensus::encode::serialize_hex(&tx);
    let back: Transaction = deserialize_hex(&hex).unwrap();
    assert_eq!(back.compute_txid(), tx.compute_txid());
    assert!(tx.vsize() <= 41 + input_vsize(Algo::MlDsa87) + 44);
}
