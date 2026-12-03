//! A minimal post-quantum P2MR wallet on top of BDK's chain crates.
//!
//! * `bdk_chain::SpkTxOutIndex` tracks the wallet's P2MR scriptPubKeys,
//! * `bdk_bitcoind_rpc::Emitter` streams blocks and mempool from a BTCX node,
//! * `btcx_p2mr` derives the keys, builds the outputs and signs the spends.
//!
//! ```text
//! cargo run --example bdk_p2mr_wallet -- --rpc http://127.0.0.1:19776 --cookie ~/.bitcoin/btcxtest/.cookie \
//!     --root-seed <64-byte hex> --network btcxtest address 0
//! ... balance
//! ... send <address> <sats> [fee rate sat/vB]
//! ```
//!
//! This is what a BDK `Wallet` would do with a P2MR keychain once miniscript has
//! a P2MR descriptor; until then the keychain is a plain list of scripts.

use bdk_bitcoind_rpc::bitcoincore_rpc::{Auth, Client, RpcApi};
use bdk_bitcoind_rpc::{Emitter, NO_EXPECTED_MEMPOOL_TXS};
use bdk_chain::local_chain::LocalChain;
use bdk_chain::spk_txout::SpkTxOutIndex;
use bitcoin::sighash::TapSighashType;
use bitcoin::{absolute, transaction, Amount, OutPoint, ScriptBuf, Sequence, Transaction, TxIn, TxOut, Witness};
use btcx_p2mr::*;
use std::collections::{BTreeMap, HashSet};

const LOOKAHEAD: u32 = 20;

struct Opts {
    rpc: String,
    auth: Auth,
    root_seed: Vec<u8>,
    net: Network,
    algo: Algo,
    cmd: Vec<String>,
}

fn opts() -> Opts {
    let mut a = std::env::args().skip(1);
    let (mut rpc, mut user, mut pass, mut cookie, mut seed, mut net, mut algo) =
        (None, None, None, None, None, BTCXTEST, Algo::MlDsa87);
    let mut cmd = vec![];
    while let Some(x) = a.next() {
        match x.as_str() {
            "--rpc" => rpc = a.next(),
            "--user" => user = a.next(),
            "--pass" => pass = a.next(),
            "--cookie" => cookie = a.next(),
            "--root-seed" => seed = a.next(),
            "--network" => net = if a.next().as_deref() == Some("regtest") { BTCX_REGTEST } else { BTCXTEST },
            "--algo" => algo = if a.next().as_deref() == Some("mldsa44") { Algo::MlDsa44 } else { Algo::MlDsa87 },
            _ => cmd.push(x),
        }
    }
    let auth = match (cookie, user, pass) {
        (Some(c), _, _) => Auth::CookieFile(c.into()),
        (None, Some(u), Some(p)) => Auth::UserPass(u, p),
        _ => Auth::None,
    };
    Opts {
        rpc: rpc.unwrap_or_else(|| format!("http://127.0.0.1:{}", net.rpc_port)),
        auth,
        root_seed: hex_decode(&seed.expect("--root-seed <hex> is required")),
        net,
        algo,
        cmd,
    }
}

fn hex_decode(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).expect("hex")).collect()
}

/// Keychain index: (change, index)
type Idx = (u32, u32);

struct Wallet {
    keys: BTreeMap<Idx, (PqKey, SingleKeyP2mr)>,
    index: SpkTxOutIndex<Idx>,
    spent: HashSet<OutPoint>,
}

impl Wallet {
    fn new(o: &Opts) -> Wallet {
        let mut w = Wallet { keys: BTreeMap::new(), index: SpkTxOutIndex::default(), spent: HashSet::new() };
        for change in 0..2 {
            for i in 0..LOOKAHEAD {
                let k = PqKey::from_seed(o.algo, pq_hd_seed(&o.root_seed, o.algo, 0, change, i).unwrap());
                let t = SingleKeyP2mr::new(&k.pubkey).unwrap();
                w.index.insert_spk((change, i), t.script_pubkey.clone());
                w.keys.insert((change, i), (k, t));
            }
        }
        w
    }

    fn scan(&mut self, tx: &Transaction) {
        for i in &tx.input {
            self.spent.insert(i.previous_output);
        }
        self.index.scan(tx);
    }

    fn sync(&mut self, client: &Client) -> anyhow_lite::Result<u32> {
        let genesis = client.get_block_hash(0)?;
        let (chain, _) = LocalChain::from_genesis_hash(genesis);
        let mut emitter = Emitter::new(client, chain.tip(), 0, NO_EXPECTED_MEMPOOL_TXS);
        let mut height = 0;
        while let Some(ev) = emitter.next_block()? {
            height = ev.block_height();
            for tx in &ev.block.txdata {
                self.scan(tx);
            }
        }
        for (tx, _) in emitter.mempool()?.update {
            self.scan(&tx);
        }
        Ok(height)
    }

    fn unspent(&self) -> Vec<(Idx, OutPoint, TxOut)> {
        self.index
            .outputs_in_range(..)
            .filter(|(_, op)| !self.spent.contains(op))
            .map(|(i, op)| (*i, op, self.index.txout(op).unwrap().1.clone()))
            .collect()
    }

    fn next_change(&self) -> &SingleKeyP2mr {
        let i = (0..LOOKAHEAD).find(|i| !self.index.is_used(&(1, *i))).unwrap_or(0);
        &self.keys[&(1, i)].1
    }
}

/// A tiny error type so the example has no extra dependencies.
mod anyhow_lite {
    pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
}

fn main() -> anyhow_lite::Result<()> {
    let o = opts();
    let mut w = Wallet::new(&o);
    match o.cmd.first().map(String::as_str) {
        Some("address") => {
            let i: u32 = o.cmd.get(1).map(|s| s.parse().unwrap()).unwrap_or(0);
            let t = &w.keys[&(0, i)].1;
            println!(
                "{{\"address\":\"{}\",\"script_pubkey\":\"{}\",\"leaf_script_size\":{},\"padding_script\":\"{}\"}}",
                t.address(&o.net),
                t.script_pubkey.to_hex_string(),
                t.leaf_script.len(),
                t.padding_script.to_hex_string()
            );
        }
        Some("balance") => {
            let client = Client::new(&o.rpc, o.auth.clone())?;
            let h = w.sync(&client)?;
            let u = w.unspent();
            let total: u64 = u.iter().map(|(_, _, o)| o.value.to_sat()).sum();
            println!("{{\"height\":{},\"utxos\":{},\"balance_sat\":{}}}", h, u.len(), total);
        }
        Some("send") => {
            let dest = address_to_script(&o.cmd[1], &o.net).or_else(|_| legacy_or_fail(&o.cmd[1]))?;
            let amount: u64 = o.cmd[2].parse()?;
            let rate: u64 = o.cmd.get(3).map(|s| s.parse().unwrap()).unwrap_or(2);
            let client = Client::new(&o.rpc, o.auth.clone())?;
            w.sync(&client)?;
            let coins = w.unspent();
            let total: u64 = coins.iter().map(|(_, _, o)| o.value.to_sat()).sum();
            let change = w.next_change().script_pubkey.clone();
            let mut tx = Transaction {
                version: transaction::Version::TWO,
                lock_time: absolute::LockTime::ZERO,
                input: coins.iter().map(|(_, op, _)| TxIn { previous_output: *op, script_sig: ScriptBuf::new(), sequence: Sequence::ENABLE_RBF_NO_LOCKTIME, witness: Witness::new() }).collect(),
                output: vec![TxOut { value: Amount::from_sat(amount), script_pubkey: dest }, TxOut { value: Amount::ZERO, script_pubkey: change }],
            };
            let prevouts: Vec<TxOut> = coins.iter().map(|(_, _, o)| o.clone()).collect();
            let mut fee = 0;
            for _ in 0..2 {
                tx.output[1].value = Amount::from_sat(total.checked_sub(amount + fee).ok_or("insufficient funds")?);
                for (n, (i, _, _)) in coins.iter().enumerate() {
                    sign_input(&mut tx, n, &prevouts, &w.keys[i].0, TapSighashType::Default)?;
                }
                fee = tx.vsize() as u64 * rate;
            }
            if tx.output[1].value.to_sat() < 546 {
                tx.output.pop(); // dust change goes to fees; sizes only shrink, so the fee still covers it
                for (n, (i, _, _)) in coins.iter().enumerate() {
                    sign_input(&mut tx, n, &prevouts, &w.keys[i].0, TapSighashType::Default)?;
                }
            }
            let txid = client.send_raw_transaction(&tx)?;
            println!("{{\"txid\":\"{}\",\"vsize\":{},\"fee_sat\":{}}}", txid, tx.vsize(), fee);
        }
        _ => {
            eprintln!("usage: bdk_p2mr_wallet --root-seed <hex> [--network btcxtest|regtest] [--rpc URL --cookie FILE | --user U --pass P] address <i> | balance | send <address> <sats> [sat/vB]");
            std::process::exit(2);
        }
    }
    Ok(())
}

fn legacy_or_fail(a: &str) -> anyhow_lite::Result<ScriptBuf> {
    Err(format!("{a}: only segwit/P2MR destinations on this network are supported by this example").into())
}
