// SPDX-License-Identifier: MIT OR Apache-2.0
//! BIP 360 Pay-to-Merkle-Root (P2MR, witness v2) outputs with post-quantum keys,
//! for wallets built on rust-bitcoin and BDK.
//!
//! Implements the BTCX wallet integration profile
//! (<https://github.com/yoniassia/Bitcoin2x/blob/master/integrations/SPEC.md>):
//!
//! * the btcxtest network constants ([`BTCXTEST`], a BIP 325 signet);
//! * the single-key template: a leaf (version `0xc2`) `<algo_id || pq_pubkey> OP_CHECKSIGPQ`
//!   paired with a deterministic `OP_RETURN` padding leaf ([`SingleKeyP2mr`]);
//! * ML-DSA-44 / ML-DSA-87 keys from a 32-byte seed, signing deterministically
//!   exactly like Bitcoin Core's BTCX `signp2mrtransaction` ([`PqKey`]);
//! * the hash-only HD derivation of those seeds ([`pq_hd_seed`]);
//! * the BIP 341/342 script-path signature message, which BIP 360 reuses
//!   ([`sighash`]), and witness construction ([`sign_input`]).
//!
//! rust-bitcoin's `Address` only knows Bitcoin's own HRPs, so P2MR addresses are
//! encoded here with `bech32` directly; scripts and transactions are ordinary
//! rust-bitcoin types and can be tracked with `bdk_chain`'s `SpkTxOutIndex`.

use bitcoin::bech32::{self, Fe32, Hrp};
use bitcoin::hashes::{sha256, Hash, HashEngine};
use bitcoin::opcodes::all::OP_RETURN;
use bitcoin::script::{Builder, PushBytesBuf, ScriptBuf};
use bitcoin::sighash::{Prevouts, SighashCache, TapSighashType};
use bitcoin::taproot::{LeafVersion, TapLeafHash, TapNodeHash};
use bitcoin::{Transaction, TxOut, Witness};
use fips204::traits::{KeyGen, SerDes, Signer, Verifier};
use sha3::digest::{ExtendableOutput, Update, XofReader};

/// `OP_CHECKSIGPQ` (BTCX, only defined in 0xc2 leaves; OP_SUCCESS187 elsewhere).
pub const OP_CHECKSIGPQ: u8 = 0xbb;
/// BIP 342 tapscript leaf version.
pub const LEAF_TAPSCRIPT: u8 = 0xc0;
/// BTCX post-quantum tapscript leaf version.
pub const LEAF_PQ_TAPSCRIPT: u8 = 0xc2;

/// Network parameters a wallet needs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Network {
    pub name: &'static str,
    pub hrp: &'static str,
    pub genesis: &'static str,
    pub magic: [u8; 4],
    pub p2p_port: u16,
    pub rpc_port: u16,
    /// First block with the P2MR and post-quantum rules.
    pub p2mr_height: u32,
    /// BIP 325 block-signing challenge (hex), empty if the network is not a signet.
    pub signet_challenge: &'static str,
}

/// btcxtest, the BTCX public test network: a BIP 325 signet with its own genesis block.
pub const BTCXTEST: Network = Network {
    name: "btcxtest",
    hrp: "tbtcx",
    genesis: "000003238ff124028657e0fe29fb5b1d5bcc151601b50b54ece72b8b774cade5",
    magic: [0xf3, 0xb7, 0x58, 0xd2],
    p2p_port: 19777,
    rpc_port: 19776,
    p2mr_height: 1,
    signet_challenge: "512102acef62092c53321461f6dc4a4153901446d2cfa25d9271131f10f4843740a284210375652f3213e537faf30f61c6b3b2026f6cafb9b5267f1e881b3c425078e7143152ae",
};

/// Regtest on a BTCX node (P2MR active from block 0).
pub const BTCX_REGTEST: Network = Network {
    name: "regtest",
    hrp: "bcrt",
    genesis: "0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206",
    magic: [0xfa, 0xbf, 0xb5, 0xda],
    p2p_port: 18444,
    rpc_port: 18443,
    p2mr_height: 0,
    signet_challenge: "",
};

/// Errors.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    UnknownKeySize(usize),
    UnknownAlgorithm(u8),
    BadKeyElement,
    BadSeed,
    BadAddress,
    NotOurOutput,
    Sighash(String),
    Sign(&'static str),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}", self)
    }
}
impl std::error::Error for Error {}

/// Post-quantum signature algorithms of the BTCX 0xc2 leaf.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Algo {
    MlDsa44,
    MlDsa87,
}

impl Algo {
    pub fn id(self) -> u8 {
        match self {
            Algo::MlDsa44 => 0x01,
            Algo::MlDsa87 => 0x02,
        }
    }
    pub fn pubkey_size(self) -> usize {
        match self {
            Algo::MlDsa44 => 1312,
            Algo::MlDsa87 => 2592,
        }
    }
    pub fn signature_size(self) -> usize {
        match self {
            Algo::MlDsa44 => 2420,
            Algo::MlDsa87 => 4627,
        }
    }
    /// The algorithm of an ID byte, as `OP_CHECKSIGPQ` reads it from a key element.
    pub fn from_id(id: u8) -> Result<Algo, Error> {
        match id {
            0x01 => Ok(Algo::MlDsa44),
            0x02 => Ok(Algo::MlDsa87),
            _ => Err(Error::UnknownAlgorithm(id)),
        }
    }
    /// Guess the algorithm of a raw key the wallet made itself; keys read from a leaf
    /// carry their ID ([`parse_key_element`]).
    pub fn from_pubkey_size(n: usize) -> Result<Algo, Error> {
        match n {
            1312 => Ok(Algo::MlDsa44),
            2592 => Ok(Algo::MlDsa87),
            _ => Err(Error::UnknownKeySize(n)),
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Algo::MlDsa44 => "mldsa44",
            Algo::MlDsa87 => "mldsa87",
        }
    }
}

fn tagged_hash(tag: &str, msg: &[u8]) -> [u8; 32] {
    let t = sha256::Hash::hash(tag.as_bytes());
    let mut e = sha256::Hash::engine();
    e.input(t.as_byte_array());
    e.input(t.as_byte_array());
    e.input(msg);
    sha256::Hash::from_engine(e).to_byte_array()
}

fn compact_size(n: usize, out: &mut Vec<u8>) {
    if n < 0xfd {
        out.push(n as u8)
    } else if n <= 0xffff {
        out.push(0xfd);
        out.extend_from_slice(&(n as u16).to_le_bytes())
    } else {
        out.push(0xfe);
        out.extend_from_slice(&(n as u32).to_le_bytes())
    }
}

/// `SHAKE256("BTCX/pqc/keygen/v1" || algo_id || seed)`, 32 bytes: the FIPS 204 xi.
pub fn expand_seed(algo: Algo, seed: &[u8; 32]) -> [u8; 32] {
    let mut h = sha3::Shake256::default();
    h.update(b"BTCX/pqc/keygen/v1");
    h.update(&[algo.id()]);
    h.update(seed);
    let mut xi = [0u8; 32];
    h.finalize_xof().read(&mut xi);
    xi
}

/// BTCX post-quantum HD derivation v1 (draft): a hash of the wallet's BIP 32
/// root seed, the algorithm and the path. No elliptic-curve step, so breaking
/// published secp256k1 keys reveals nothing about these keys.
pub fn pq_hd_seed(root_seed: &[u8], algo: Algo, account: u32, change: u32, index: u32) -> Result<[u8; 32], Error> {
    if !(16..=64).contains(&root_seed.len()) {
        return Err(Error::BadSeed);
    }
    let mut msg = Vec::with_capacity(80);
    compact_size(root_seed.len(), &mut msg);
    msg.extend_from_slice(root_seed);
    msg.push(algo.id());
    msg.extend_from_slice(&account.to_le_bytes());
    msg.extend_from_slice(&change.to_le_bytes());
    msg.extend_from_slice(&index.to_le_bytes());
    Ok(tagged_hash("BTCX/PQHD/v1", &msg))
}

enum Secret {
    MlDsa44(fips204::ml_dsa_44::PrivateKey),
    MlDsa87(fips204::ml_dsa_87::PrivateKey),
}

/// A post-quantum key pair, generated from a 32-byte seed as Bitcoin Core's `pqkeygen` does.
pub struct PqKey {
    pub algo: Algo,
    pub seed: [u8; 32],
    pub pubkey: Vec<u8>,
    secret: Secret,
}

impl PqKey {
    pub fn from_seed(algo: Algo, seed: [u8; 32]) -> PqKey {
        let xi = expand_seed(algo, &seed);
        match algo {
            Algo::MlDsa44 => {
                let (pk, sk) = fips204::ml_dsa_44::KG::keygen_from_seed(&xi);
                PqKey { algo, seed, pubkey: pk.into_bytes().to_vec(), secret: Secret::MlDsa44(sk) }
            }
            Algo::MlDsa87 => {
                let (pk, sk) = fips204::ml_dsa_87::KG::keygen_from_seed(&xi);
                PqKey { algo, seed, pubkey: pk.into_bytes().to_vec(), secret: Secret::MlDsa87(sk) }
            }
        }
    }

    /// Deterministic (rnd = 0^32), pure mode, empty context: byte-identical to Bitcoin Core's BTCX signer.
    pub fn sign(&self, msg: &[u8]) -> Result<Vec<u8>, Error> {
        Ok(match &self.secret {
            Secret::MlDsa44(sk) => sk.try_sign_with_seed(&[0u8; 32], msg, &[]).map_err(Error::Sign)?.to_vec(),
            Secret::MlDsa87(sk) => sk.try_sign_with_seed(&[0u8; 32], msg, &[]).map_err(Error::Sign)?.to_vec(),
        })
    }
}

/// Verify a post-quantum signature (the algorithm is chosen by the public key size, as in consensus).
pub fn pq_verify(pubkey: &[u8], sig: &[u8], msg: &[u8]) -> bool {
    match Algo::from_pubkey_size(pubkey.len()) {
        Ok(Algo::MlDsa44) => {
            let (Ok(pk), Ok(s)) = (<[u8; 1312]>::try_from(pubkey), <[u8; 2420]>::try_from(sig)) else { return false };
            fips204::ml_dsa_44::PublicKey::try_from_bytes(pk).map(|k| k.verify(msg, &s, &[])).unwrap_or(false)
        }
        Ok(Algo::MlDsa87) => {
            let (Ok(pk), Ok(s)) = (<[u8; 2592]>::try_from(pubkey), <[u8; 4627]>::try_from(sig)) else { return false };
            fips204::ml_dsa_87::PublicKey::try_from_bytes(pk).map(|k| k.verify(msg, &s, &[])).unwrap_or(false)
        }
        Err(_) => false,
    }
}

/// `TaggedHash("TapLeaf", leaf_version || compact_size(script) || script)`.
pub fn leaf_hash(script: &ScriptBuf, leaf_version: u8) -> TapLeafHash {
    TapLeafHash::from_script(script, LeafVersion::from_consensus(leaf_version).expect("even leaf version"))
}

/// The key as `OP_CHECKSIGPQ` pops it: the algorithm ID byte, then the raw public key.
pub fn key_element(algo: Algo, pubkey: &[u8]) -> Result<Vec<u8>, Error> {
    if pubkey.len() != algo.pubkey_size() {
        return Err(Error::UnknownKeySize(pubkey.len()));
    }
    let mut e = Vec::with_capacity(1 + pubkey.len());
    e.push(algo.id());
    e.extend_from_slice(pubkey);
    Ok(e)
}

/// Split a key element into its algorithm and raw key. The ID decides the algorithm;
/// a known ID with the wrong key size is invalid.
pub fn parse_key_element(elem: &[u8]) -> Result<(Algo, &[u8]), Error> {
    let (&id, pubkey) = elem.split_first().ok_or(Error::BadKeyElement)?;
    let algo = Algo::from_id(id)?;
    if pubkey.len() != algo.pubkey_size() {
        return Err(Error::BadKeyElement);
    }
    Ok((algo, pubkey))
}

/// `<algo_id || pq_pubkey> OP_CHECKSIGPQ`
pub fn pq_leaf_script(algo: Algo, pubkey: &[u8]) -> Result<ScriptBuf, Error> {
    let push = PushBytesBuf::try_from(key_element(algo, pubkey)?).expect("< 4 GiB");
    let mut s = Builder::new().push_slice(push).into_script().into_bytes();
    s.push(OP_CHECKSIGPQ);
    Ok(ScriptBuf::from_bytes(s))
}

/// `OP_RETURN <TaggedHash("BTCX/P2MRPad", pq leaf hash)>`, a 0xc0 leaf.
pub fn padding_leaf_script(pq_leaf: &TapLeafHash) -> ScriptBuf {
    let nonce = tagged_hash("BTCX/P2MRPad", pq_leaf.as_byte_array());
    Builder::new().push_opcode(OP_RETURN).push_slice(nonce).into_script()
}

/// `OP_2 <merkle root>`
pub fn p2mr_script_pubkey(merkle_root: &[u8; 32]) -> ScriptBuf {
    let mut s = vec![0x52, 0x20];
    s.extend_from_slice(merkle_root);
    ScriptBuf::from_bytes(s)
}

pub fn is_p2mr_script(spk: &ScriptBuf) -> bool {
    let b = spk.as_bytes();
    b.len() == 34 && b[0] == 0x52 && b[1] == 0x20
}

/// bech32m address of a P2MR Merkle root (`tbtcx1z…` on btcxtest).
pub fn p2mr_address(merkle_root: &[u8; 32], net: &Network) -> String {
    let hrp = Hrp::parse(net.hrp).expect("valid hrp");
    bech32::segwit::encode(hrp, Fe32::Z, merkle_root).expect("valid program")
}

/// Decode any segwit address under `net` into its scriptPubKey (all witness versions, BIP 350).
pub fn address_to_script(addr: &str, net: &Network) -> Result<ScriptBuf, Error> {
    let (hrp, ver, prog) = bech32::segwit::decode(addr).map_err(|_| Error::BadAddress)?;
    if hrp.as_str() != net.hrp {
        return Err(Error::BadAddress);
    }
    let v = ver.to_u8();
    let mut s = vec![if v == 0 { 0 } else { 0x50 + v }, prog.len() as u8];
    s.extend_from_slice(&prog);
    Ok(ScriptBuf::from_bytes(s))
}

/// A single-key BTCX P2MR output.
#[derive(Debug, Clone)]
pub struct SingleKeyP2mr {
    pub algo: Algo,
    pub pubkey: Vec<u8>,
    pub leaf_script: ScriptBuf,
    pub leaf_hash: TapLeafHash,
    pub padding_script: ScriptBuf,
    pub merkle_root: [u8; 32],
    pub script_pubkey: ScriptBuf,
    /// `0xc3 || padding leaf hash`
    pub control_block: Vec<u8>,
}

impl SingleKeyP2mr {
    /// The output of a key the wallet made itself (algorithm from the key size).
    pub fn new(pubkey: &[u8]) -> Result<SingleKeyP2mr, Error> {
        Self::with_algo(Algo::from_pubkey_size(pubkey.len())?, pubkey)
    }

    pub fn with_algo(algo: Algo, pubkey: &[u8]) -> Result<SingleKeyP2mr, Error> {
        let leaf_script = pq_leaf_script(algo, pubkey)?;
        let lh = leaf_hash(&leaf_script, LEAF_PQ_TAPSCRIPT);
        let padding_script = padding_leaf_script(&lh);
        let ph = leaf_hash(&padding_script, LEAF_TAPSCRIPT);
        let root = TapNodeHash::from_node_hashes(TapNodeHash::from(lh), TapNodeHash::from(ph)).to_byte_array();
        let mut control_block = vec![LEAF_PQ_TAPSCRIPT | 1];
        control_block.extend_from_slice(ph.as_byte_array());
        Ok(SingleKeyP2mr {
            algo,
            pubkey: pubkey.to_vec(),
            leaf_script,
            leaf_hash: lh,
            padding_script,
            merkle_root: root,
            script_pubkey: p2mr_script_pubkey(&root),
            control_block,
        })
    }

    pub fn address(&self, net: &Network) -> String {
        p2mr_address(&self.merkle_root, net)
    }
}

/// BIP 341 signature message with the BIP 342 extension for a leaf spend (what BIP 360 uses).
pub fn sighash(tx: &Transaction, index: usize, prevouts: &[TxOut], leaf: TapLeafHash, ty: TapSighashType) -> Result<[u8; 32], Error> {
    let mut cache = SighashCache::new(tx);
    cache
        .taproot_script_spend_signature_hash(index, &Prevouts::All(prevouts), leaf, ty)
        .map(|h| h.to_byte_array())
        .map_err(|e| Error::Sighash(e.to_string()))
}

/// Sign input `index`, which spends `key`'s single-key P2MR output, and set its witness.
pub fn sign_input(tx: &mut Transaction, index: usize, prevouts: &[TxOut], key: &PqKey, ty: TapSighashType) -> Result<(), Error> {
    let t = SingleKeyP2mr::with_algo(key.algo, &key.pubkey)?;
    if prevouts.get(index).map(|o| &o.script_pubkey) != Some(&t.script_pubkey) {
        return Err(Error::NotOurOutput);
    }
    let msg = sighash(tx, index, prevouts, t.leaf_hash, ty)?;
    let mut sig = key.sign(&msg)?;
    if ty != TapSighashType::Default {
        sig.push(ty as u8);
    }
    let mut w = Witness::new();
    w.push(sig);
    w.push(t.leaf_script.as_bytes());
    w.push(&t.control_block);
    tx.input[index].witness = w;
    Ok(())
}

/// Virtual size of one single-key P2MR input, for fee estimation.
pub fn input_vsize(algo: Algo) -> usize {
    let script = algo.pubkey_size() + 3 + 1;
    let sig = algo.signature_size();
    let witness = 1 + 3 + sig + 3 + script + 1 + 33;
    (41 * 4 + witness).div_ceil(4)
}
