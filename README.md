# Rocket Pool v1.4.1 verification

Verify the four deployed contracts against the [Rocket Pool v1.4.1 release](https://github.com/rocket-pool/rocketpool/tree/db059d9403ca100e03e250d7c0149032528dd11a). The verifier uses read-only RPC and Etherscan requests. It works before and after governance executes the upgrade.

## Run

Use Node.js 20 or 22, npm and Git. Copy `.env.example` to `.env` and set `ETH_RPC` to an execution RPC for the selected network and `ETHERSCAN_API_KEY` to an Etherscan V2 key. The example selects mainnet. Exported shell variables take precedence over `.env`.

| NETWORK | ROCKET_STORAGE | RocketUpgradeOneDotFourDotOne |
| --- | --- | --- |
| mainnet | `0x1d8f8f00cfa6758d7bE78336684788Fb0ee0Fa46` | [0x3147E50DC139b41d68B7cB8fBA87dD2579a08429](https://etherscan.io/address/0x3147E50DC139b41d68B7cB8fBA87dD2579a08429#code) |
| hoodi | `0x594Fb75D3dc2DFa0150Ad03F99F97817747dd4E1` | [0x0d330Fd2767124082E5252337104B6eD409F3b2E](https://hoodi.etherscan.io/address/0x0d330Fd2767124082E5252337104B6eD409F3b2E#code) |

From the repository root, run

```sh
./verify.sh
```

The script initializes the pinned submodule, installs locked dependencies, forces a fresh production build and runs the checks. After a successful build, `node verify.js` repeats the network checks using the existing artifacts. A failed check exits with a nonzero status.

## What gets checked

1. Confirm the RPC chain ID and the upgrade contract's RocketStorage address.
2. Read the addresses and compressed ABIs for `BeaconStateVerifier`, `RocketMegapoolManager` and `RocketNodeStaking` from the upgrade contract. Compare each decoded ABI with the release build.
3. Check all four creation receipts and deployed addresses. Compare each transaction's full input with the compiled creation bytecode and expected constructor arguments, then decode the BeaconStateVerifier constructor from the creation transaction. The verifier prints both addresses, slots per historical root and all seven fork slots. It checks each slot against the published [mainnet](https://github.com/ethereum/consensus-specs/blob/master/configs/mainnet.yaml) or [Hoodi](https://github.com/eth-clients/hoodi/blob/main/metadata/config.yaml) epoch multiplied by 32, independently of the deployment script.
4. Compare the contract name, source path, compiler version and every source file returned by Etherscan with the release build. Hoodi's similar-match records may include the release's legacy source banner. The creation transaction comparison uses the exact compiled bytecode on both networks.
