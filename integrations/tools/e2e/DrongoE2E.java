// SPDX-License-Identifier: MIT
// Used by run_e2e.py: java -cp <patched drongo runtime classpath> DrongoE2E.java <mode> ...
import com.sparrowwallet.drongo.KeyDerivation;
import com.sparrowwallet.drongo.KeyPurpose;
import com.sparrowwallet.drongo.Network;
import com.sparrowwallet.drongo.Utils;
import com.sparrowwallet.drongo.address.Address;
import com.sparrowwallet.drongo.crypto.ECKey;
import com.sparrowwallet.drongo.p2mr.P2MR;
import com.sparrowwallet.drongo.p2mr.P2MRScheme;
import com.sparrowwallet.drongo.p2mr.P2MRWallet;
import com.sparrowwallet.drongo.p2mr.PQKey;
import com.sparrowwallet.drongo.policy.Policy;
import com.sparrowwallet.drongo.policy.PolicyType;
import com.sparrowwallet.drongo.protocol.*;
import com.sparrowwallet.drongo.psbt.PSBT;
import com.sparrowwallet.drongo.wallet.*;

import java.util.*;

public class DrongoE2E {
    static final String MNEMONIC = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

    public static void main(String[] args) throws Exception {
        Network.set(Network.REGTEST);
        switch(args[0]) {
            case "address", "sign" -> singleKey(args);
            // wallet-address <scheme>: receive address 0 of the P2MR wallet of the BIP39 test mnemonic
            case "wallet-address" -> System.out.println(wallet(args[1]).getFreshNode(KeyPurpose.RECEIVE).getAddress());
            // wallet-keys <scheme>: that address's post-quantum seed and, for hybrid schemes, Schnorr WIF (for the node's p2mrsignpsbt)
            case "wallet-keys" -> {
                Wallet wallet = wallet(args[1]);
                WalletNode node = wallet.getFreshNode(KeyPurpose.RECEIVE);
                System.out.println(Utils.bytesToHex(P2MRWallet.getPQKey(wallet, node).getSeed()));
                if(P2MRWallet.getScheme(wallet).isHybrid()) {
                    System.out.println(wallet.getKeystores().getFirst().getKey(node).getPrivateKeyEncoded().toString());
                }
            }
            // wallet-psbt <scheme> <funding tx hex> <pay to> <amount> <fee rate> <block height>: the wallet's unsigned PSBT (v2), its v0 export
            // without xpubs (what Sparrow's Save Transaction writes), then its own signed transaction
            case "wallet-psbt" -> {
                int height = Integer.parseInt(args[6]);
                Wallet wallet = fundedWallet(args[1], args[2], height);
                TransactionParameters params = new TransactionParameters(List.of(new PriorityUtxoSelector(height)), Collections.emptyList(),
                        List.of(new Payment(Address.fromString(args[3]), "e2e", Long.parseLong(args[4]), false)), Collections.emptyList(),
                        Collections.emptySet(), Double.parseDouble(args[5]), 1.0d, 1.0d, null, height, false, false, true);
                PSBT psbt = wallet.createWalletTransaction(params).createPSBT();
                System.out.println(psbt.toBase64String());
                System.out.println(psbt.getForExport().toBase64String(false));
                wallet.sign(psbt);
                wallet.finalise(psbt);
                System.out.println(Utils.bytesToHex(psbt.extractTransaction().bitcoinSerialize()));
            }
            // wallet-sign-psbt <scheme> <funding tx hex> <base64 psbt> <block height>: sign and finalise a PSBT made elsewhere (e.g. the node's PSBT v2)
            case "wallet-sign-psbt" -> {
                Wallet wallet = fundedWallet(args[1], args[2], Integer.parseInt(args[4]));
                PSBT psbt = PSBT.fromString(args[3]);
                if(!wallet.canSign(psbt)) {
                    throw new IllegalStateException("wallet cannot sign this PSBT");
                }
                wallet.sign(psbt);
                wallet.finalise(psbt);
                System.out.println(Utils.bytesToHex(psbt.extractTransaction().bitcoinSerialize()));
            }
            // wallet-finalize-psbt <base64 psbt>: finalise a PSBT the node signed with p2mrsignpsbt, without wallet keys
            case "wallet-finalize-psbt" -> {
                PSBT psbt = PSBT.fromString(args[1]);
                new Wallet().finalise(psbt);
                System.out.println(Utils.bytesToHex(psbt.extractTransaction().bitcoinSerialize()));
            }
            default -> throw new IllegalArgumentException(args[0]);
        }
    }

    static void singleKey(String[] args) {
        PQKey key = PQKey.fromRootSeed(Utils.hexToBytes(args[1]), PQKey.Algorithm.MLDSA87, 0, 0, 0);
        P2MR p2mr = new P2MR(key.getPublicKey());
        if(args[0].equals("address")) {
            System.out.println(p2mr.getAddress().toString());
            return;
        }
        // sign <root seed> <unsigned tx hex> <value of the P2MR output it spends>
        Transaction tx = new Transaction(Utils.hexToBytes(args[2]));
        List<TransactionOutput> spent = List.of(new TransactionOutput(tx, Long.parseLong(args[3]), p2mr.getOutputScript()));
        P2MR.signInput(tx, 0, spent, key, SigHash.DEFAULT);
        System.out.println(Utils.bytesToHex(tx.bitcoinSerialize()));
    }

    static Wallet wallet(String scheme) throws Exception {
        DeterministicSeed seed = new DeterministicSeed(MNEMONIC, "", 0, DeterministicSeed.Type.BIP39);
        Wallet wallet = new Wallet("e2e");
        wallet.setPolicyType(PolicyType.SINGLE_HD);
        wallet.setScriptType(ScriptType.P2MR);
        wallet.setP2MRScheme(P2MRScheme.fromName(scheme));
        wallet.getKeystores().add(Keystore.fromSeed(seed, PolicyType.SINGLE_HD, KeyDerivation.parsePath("m/360'/1'/0'")));
        wallet.setDefaultPolicy(Policy.getPolicy(PolicyType.SINGLE_HD, ScriptType.P2MR, wallet.getKeystores(), 1));
        wallet.setGapLimit(2);
        wallet.setStoredBlockHeight(200);
        P2MRWallet.extendAddressPool(wallet);
        return wallet;
    }

    /** The wallet, knowing the funding transaction's outputs to its addresses as confirmed coins. */
    static Wallet fundedWallet(String scheme, String fundingHex, int height) throws Exception {
        Wallet wallet = wallet(scheme);
        wallet.setStoredBlockHeight(height);
        Transaction funding = new Transaction(Utils.hexToBytes(fundingHex));
        wallet.updateTransactions(Map.of(funding.getTxId(), new BlockTransaction(funding.getTxId(), height, new Date(), 0L, funding)));
        Map<Script, WalletNode> scripts = new HashMap<>();
        for(KeyPurpose keyPurpose : KeyPurpose.DEFAULT_PURPOSES) {
            for(WalletNode node : wallet.getNode(keyPurpose).getChildren()) {
                scripts.put(node.getOutputScript(), node);
            }
        }
        for(TransactionOutput output : funding.getOutputs()) {
            WalletNode node = scripts.get(output.getScript());
            if(node != null) {
                node.getTransactionOutputs().add(new BlockTransactionHashIndex(funding.getTxId(), height, new Date(), 0L, output.getIndex(), output.getValue()));
            }
        }
        return wallet;
    }
}
