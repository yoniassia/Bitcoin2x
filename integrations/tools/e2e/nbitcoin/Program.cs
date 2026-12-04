// End-to-end helper for the NBitcoin patch: derives a BTCX single-key P2MR
// address with NBitcoin's P2MR support and signs a spend of it.
//
//   NBitcoinE2E address <root seed hex>
//   NBitcoinE2E sign <root seed hex> <unsigned tx hex> <sats>
//
// NBitcoin has no post-quantum signer, so ML-DSA comes from BouncyCastle.
using System;
using NBitcoin;
using NBitcoin.Altcoins;
using NBitcoin.DataEncoders;
using Org.BouncyCastle.Crypto.Parameters;
using Org.BouncyCastle.Crypto.Signers;

const uint Index = 11;
if (args.Length < 2) { Console.Error.WriteLine("usage: NBitcoinE2E address|sign <root seed hex> [tx hex] [sats]"); return 2; }
var network = BTCX.Instance.Regtest;
var root = Encoders.Hex.DecodeData(args[1]);
var xi = P2MR.KeyGenSeed(P2MR.Algorithm.MLDSA87, P2MR.HDSeed(root, P2MR.Algorithm.MLDSA87, 0, 0, Index));
var priv = MLDsaPrivateKeyParameters.FromSeed(MLDsaParameters.ml_dsa_87, xi);
var key = new P2MRSingleKey(priv.GetPublicKeyEncoded());
if (args[0] == "address")
{
	Console.WriteLine($"{{\"address\": \"{key.GetAddress(network)}\", \"output\": \"{key.ScriptPubKey.ToHex()}\"}}");
	return 0;
}
if (args[0] == "sign" && args.Length == 4)
{
	var tx = Transaction.Parse(args[2], network);
	var spent = new[] { new TxOut(Money.Satoshis(long.Parse(args[3])), key.ScriptPubKey) };
	key.SignInput(tx, 0, spent, msg =>
	{
		var signer = new MLDsaSigner(MLDsaParameters.ml_dsa_87, true);
		signer.Init(true, priv);
		signer.BlockUpdate(msg, 0, msg.Length);
		return signer.GenerateSignature();
	});
	Console.WriteLine(tx.ToHex());
	return 0;
}
Console.Error.WriteLine("usage: NBitcoinE2E address|sign <root seed hex> [tx hex] [sats]");
return 2;
