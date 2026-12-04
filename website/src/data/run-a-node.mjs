// Copy-paste prompts that let an AI agent with cloud access set up a BTCX testnet node.
// Used by scripts/build.mjs for /run-a-node/ (HTML) and /run-a-node.md (for agents to fetch).
// Keep in sync with docs/run-a-node.md and contrib/install-node.sh.

export const INSTALL_CMD =
  "curl -fsSL https://raw.githubusercontent.com/yoniassia/Bitcoin2x/master/contrib/install-node.sh | sudo bash";
export const SEEDS = [
  ["seed.testnet.bitcoin2x.org", "178.105.98.246"],
  ["seed2.testnet.bitcoin2x.org", "5.222.62.161"],
];
export const EXPLORER_API = "https://explorer.bitcoin2x.org/api (or https://5-222-62-161.sslip.io/api if that name does not resolve yet)";

// Steps every prompt shares. {VM} is replaced with the cloud-specific server step.
const COMMON = (cloud, vm, firewall, extra = []) => [
  `Set up a BTCX testnet node for me on ${cloud}. BTCX is an experimental post-quantum fork of Bitcoin Core (BIP 360 P2MR outputs, ML-DSA signatures) running a public testnet. It is not Bitcoin and its coins have no value. Full instructions: https://bitcoin2x.org/run-a-node.md`,
  ``,
  `Rules: before you create anything that costs money, show me the plan and the expected monthly cost and wait for my OK. Use my existing SSH key (create one only if I have none, and never print private keys). Do not open the RPC port 19776 to the internet.`,
  ``,
  `1. Create the server. ${vm}`,
  `2. Open the firewall. ${firewall} Allow SSH (TCP 22, from my IP if you can) and TCP 19777 inbound from 0.0.0.0/0 for BTCX peers.`,
  `3. SSH in as the default user and run:`,
  `   ${INSTALL_CMD}`,
  `   It downloads the release binaries and checks their SHA256SUMS. Add BTCX_PRUNE=2000 before "bash" (sudo BTCX_PRUNE=2000 bash) on servers with less than 60 GB of disk (the full chain is about 35 GB; pruned it needs about 15 GB).`,
  ...extra,
  `4. Verify. "btcx-cli getblockchaininfo" must show chain "btcxtest" and "blocks" rising towards the tip at ${EXPLORER_API} (field chain.height). "btcx-cli getconnectioncount" must be 2 or more, and "btcx-cli getpeerinfo" should list ${SEEDS.map(([, ip]) => ip + ":19777").join(" or ")}. From outside, "nc -vz <public IP> 19777" must connect.`,
  `5. Report back: the public IP, the SSH command, block height versus the explorer tip, peer count, whether port 19777 is reachable, and the monthly cost.`,
];

export const CLOUDS = [
  {
    id: "oracle",
    name: "Oracle Cloud (Always Free)",
    cli: "OCI CLI (oci) or the Oracle Cloud console",
    note: "Oracle's Always Free tier covers this: an Arm server with up to 2 OCPUs and 12 GB of memory, and 200 GB of block storage in total. It must be in your home region.",
    prompt: COMMON(
      "Oracle Cloud Infrastructure (OCI), using the oci CLI",
      `In my home region and an availability domain with capacity, launch a VM.Standard.A1.Flex instance (Always Free) with 2 OCPUs and 12 GB memory, the latest Canonical Ubuntu 24.04 aarch64 platform image, a 100 GB boot volume and a public IPv4 address. If no VCN exists, create one with a public subnet, an internet gateway and a default route (0.0.0.0/0) to it. If you get "Out of host capacity", try the other availability domains, or 1 OCPU and 6 GB.`,
      `In the subnet's security list (or the network security group the instance uses), add a stateful ingress rule: source 0.0.0.0/0, protocol TCP, destination port 19777.`,
      [`   Oracle's Ubuntu images also block ports with iptables inside the server. The install script adds an ACCEPT rule for 19777 before Oracle's REJECT rule and saves it; check with "sudo iptables -L INPUT -n --line-numbers".`],
    ),
  },
  {
    id: "hetzner",
    name: "Hetzner Cloud",
    cli: "hcloud CLI",
    note: "What the BTCX seed nodes run on. A CX23 or CAX11 costs a few euros a month.",
    prompt: COMMON(
      "Hetzner Cloud, using the hcloud CLI",
      `Create a server of type cx23 (or cax11 for Arm) with image ubuntu-24.04, my SSH key, and a public IPv4, in a location such as nbg1, fsn1 or hel1.`,
      `Create a Hetzner firewall with inbound rules for TCP 22 and TCP 19777 and apply it to the server (or attach no firewall at all).`,
    ),
  },
  {
    id: "digitalocean",
    name: "DigitalOcean",
    cli: "doctl",
    note: "A Basic Droplet with 2 GB memory and a 50 GB disk is enough.",
    prompt: COMMON(
      "DigitalOcean, using doctl",
      `Create a Basic Droplet (size s-1vcpu-2gb or larger) with image ubuntu-24-04-x64, my SSH key, in the region closest to me.`,
      `Cloud Firewalls are off unless one is attached. If I use one, add inbound TCP 22 and TCP 19777 rules and attach it to the Droplet.`,
    ),
  },
  {
    id: "vultr",
    name: "Vultr",
    cli: "vultr-cli",
    note: "A Regular Performance Cloud Compute server with 2 GB memory and a 55 GB disk.",
    prompt: COMMON(
      "Vultr, using vultr-cli",
      `Create a Cloud Compute instance (plan vc2-1c-2gb or larger) with the Ubuntu 24.04 x64 OS image and my SSH key.`,
      `If a Vultr firewall group is attached, add inbound TCP 22 and TCP 19777. Vultr's Ubuntu image enables ufw; the install script opens 19777 in ufw itself.`,
    ),
  },
  {
    id: "aws",
    name: "Amazon Web Services (EC2)",
    cli: "AWS CLI (aws)",
    note: "A t4g.medium (Arm, 2 vCPU, 4 GB) with a 60 GB gp3 volume works well.",
    prompt: COMMON(
      "AWS EC2, using the aws CLI",
      `In my default region, launch a t4g.medium instance (or t3.medium for x86) from the current Canonical Ubuntu 24.04 AMI (look it up with the SSM parameter /aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id, or amd64 for t3), with a 60 GB gp3 root volume, my key pair, and a public IPv4 in a public subnet.`,
      `Create a security group with inbound TCP 22 and TCP 19777 rules and attach it to the instance.`,
      [`   The default user is "ubuntu".`],
    ),
  },
  {
    id: "gcp",
    name: "Google Cloud (Compute Engine)",
    cli: "gcloud",
    note: "An e2-medium with a 60 GB balanced disk.",
    prompt: COMMON(
      "Google Cloud Compute Engine, using gcloud",
      `Create an e2-medium VM with image family ubuntu-2404-lts-amd64 from project ubuntu-os-cloud, a 60 GB pd-balanced boot disk, an external IPv4, and the network tag btcx-node. Use OS Login or my SSH key.`,
      `Create a VPC firewall rule on the VM's network allowing ingress tcp:19777 from 0.0.0.0/0 to targets tagged btcx-node (SSH is usually allowed by the default network).`,
    ),
  },
  {
    id: "azure",
    name: "Microsoft Azure",
    cli: "Azure CLI (az)",
    note: "A Standard_B2s with a 64 GB OS disk.",
    prompt: COMMON(
      "Microsoft Azure, using the az CLI",
      `Create a resource group named btcx-node, then a VM with image Ubuntu2404, size Standard_B2s, a 64 GB OS disk, a public IP, admin user azureuser and my SSH public key.`,
      `Run "az vm open-port" for port 19777 on the VM (this adds a rule to its network security group); SSH on 22 is opened by default.`,
    ),
  },
  {
    id: "linode",
    name: "Akamai (Linode)",
    cli: "linode-cli",
    note: "A Shared CPU Linode 2 GB with a 50 GB disk.",
    prompt: COMMON(
      "Akamai Cloud (Linode), using linode-cli",
      `Create a Linode of type g6-standard-1 with image linode/ubuntu24.04, my SSH key as an authorized key, and a strong random root password that you keep to yourself.`,
      `Cloud Firewall is optional. If one is attached, add inbound TCP 22 and TCP 19777.`,
    ),
  },
  {
    id: "any",
    name: "Any Linux server over SSH",
    cli: "SSH",
    note: "Your own machine or any VPS running Ubuntu 22.04 or 24.04.",
    prompt: COMMON(
      "the Ubuntu server I give you SSH access to (ask me for the host and user)",
      `Use the existing server. Check it runs Ubuntu 22.04 or 24.04 with at least 1 GB of memory and 20 GB of free disk (60 GB for the full chain, which is about 35 GB).`,
      `If the server is behind a router or a provider firewall, tell me to forward or allow TCP 19777 to it.`,
    ),
  },
];

export const promptText = (c) => c.prompt.join("\n");
