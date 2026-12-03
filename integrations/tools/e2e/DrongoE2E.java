// SPDX-License-Identifier: MIT
// Used by run_e2e.py: java -cp <patched drongo runtime classpath> DrongoE2E.java address|sign ...
import com.sparrowwallet.drongo.Network;
import com.sparrowwallet.drongo.Utils;
import com.sparrowwallet.drongo.p2mr.P2MR;
import com.sparrowwallet.drongo.p2mr.PQKey;
import com.sparrowwallet.drongo.protocol.SigHash;
import com.sparrowwallet.drongo.protocol.Transaction;
import com.sparrowwallet.drongo.protocol.TransactionOutput;

import java.util.List;

public class DrongoE2E {
    public static void main(String[] args) {
        Network.set(Network.REGTEST);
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
}
