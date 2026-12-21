const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { inflateSync } = require('node:zlib')
const { setTimeout: delay } = require('node:timers/promises')
const { ethers } = require('ethers')
const fetch = require('node-fetch')
const Diff = require('diff')
require('colors')
require('dotenv').config()

const beaconChains = require('./rocketpool/scripts/upgrade-beacon-chains')
const upgradeName = 'RocketUpgradeOneDotFourDotOne'
const replacements = ['BeaconStateVerifier', 'RocketMegapoolManager', 'RocketNodeStaking']
const sources = {
  RocketUpgradeOneDotFourDotOne: 'contracts/contract/upgrade/RocketUpgradeOneDotFourDotOne.sol',
  BeaconStateVerifier: 'contracts/contract/util/BeaconStateVerifier.sol',
  RocketMegapoolManager: 'contracts/contract/megapool/RocketMegapoolManager.sol',
  RocketNodeStaking: 'contracts/contract/node/RocketNodeStaking.sol'
}

const networks = {
  mainnet: {
    chainId: 1,
    // https://github.com/ethereum/consensus-specs/blob/master/configs/mainnet.yaml
    forkEpochs: [74240, 144896, 194048, 269568, 364032, 411392, 505600],
    storage: '0x1d8f8f00cfa6758d7bE78336684788Fb0ee0Fa46',
    upgrade: '0x3147E50DC139b41d68B7cB8fBA87dD2579a08429',
    transactions: {
      RocketUpgradeOneDotFourDotOne: '0x6cab8d33e86b42a157a09d16c9df42e9c4693c83b678182ae7dbed7a8e81803d',
      BeaconStateVerifier: '0xbc21d97c3fba19998d46fa211dd39a342c35d4523230b70f48814310cb1413b1',
      RocketMegapoolManager: '0x492521de515d727220d4cb6f8203dca8ca0c4f5d4c426c00902cbf054dd80b23',
      RocketNodeStaking: '0x5553cad585b190297c105bf4eb6c83a33a5294204c44ce236b61f94e355d2776'
    }
  },
  hoodi: {
    chainId: 560048,
    // https://github.com/eth-clients/hoodi/blob/main/metadata/config.yaml
    forkEpochs: [0, 0, 0, 0, 2048, 50688, 143616],
    storage: '0x594Fb75D3dc2DFa0150Ad03F99F97817747dd4E1',
    upgrade: '0x0d330Fd2767124082E5252337104B6eD409F3b2E',
    transactions: {
      RocketUpgradeOneDotFourDotOne: '0x8cfd5ae46e8181ffcadc61fd8727b0b0132a892244d281aff482303a0a6fd4ac',
      BeaconStateVerifier: '0xb8b5b1398f38f19dd57466b90bbf2cb4541cfb0eabf64136d9caf4f32f93a259',
      RocketMegapoolManager: '0x5eae5ff2423138673c4e1ebd42a4900ae8d17e7a96f3413b7c874b5eac8ba3f1',
      RocketNodeStaking: '0x193992185d8a5a419a840063be15e09e21ba21c2de0c0dd81e2b61946d5a49ad'
    }
  }
}

function readArtifact (name) {
  return require(`./rocketpool/artifacts/${sources[name]}/${name}.json`)
}

async function checkSources (network, name, address, expectedFiles) {
  const params = new URLSearchParams({
    chainid: network.chainId,
    module: 'contract',
    action: 'getsourcecode',
    address,
    apikey: process.env.ETHERSCAN_API_KEY
  })
  let response
  try {
    response = await fetch('https://api.etherscan.io/v2/api?' + params, { timeout: 30000 })
  } catch (error) {
    throw new Error(`Etherscan request failed for ${name} (${error.code || error.type})`)
  }
  if (!response.ok) throw new Error(`Etherscan HTTP ${response.status} for ${name}`)
  const data = await response.json()
  if (data.status !== '1') throw new Error(`Etherscan lookup failed for ${name}: ${data.result}`)
  const record = data.result[0]
  assert.equal(record.ContractName, name, `Unexpected contract at ${address}`)
  assert.equal(record.ContractFileName, sources[name], `Wrong source path for ${name}`)
  assert.equal(record.CompilerVersion, 'v0.8.30+commit.73712a01', `Wrong compiler for ${name}`)
  const raw = record.SourceCode
  const input = JSON.parse(raw.startsWith('{{') ? raw.slice(1, -1) : raw)
  assert.deepEqual(Object.keys(input.sources).sort(), expectedFiles.sort(), `Source list mismatch for ${name}`)

  // Hoodi's similar-match records include the legacy Rocket Pool banner.
  const banner = network === networks.hoodi ? fs.readFileSync('rocketpool/scripts/preamble.sol', 'utf8') : ''
  for (const file of expectedFiles) {
    const expected = fs.readFileSync(path.join('rocketpool', file), 'utf8')
    const actual = input.sources[file].content
    if (actual !== expected && actual !== banner + expected) {
      console.error(Diff.createPatch(file, expected, actual))
      throw new Error(`Source mismatch for ${name} at ${address}`)
    }
  }
  await delay(400)
}

function checkVerifierConstructor (network, factory, data) {
  const encoded = ethers.utils.hexDataSlice(data, ethers.utils.hexDataLength(factory.bytecode))
  const [storage, historicalRoot, slots, roots] = ethers.utils.defaultAbiCoder.decode(
    factory.interface.deploy.inputs, encoded
  )
  assert.equal(storage, network.storage, 'Verifier RocketStorage mismatch')
  assert.equal(historicalRoot.toNumber(), 8192, 'Incorrect slots per historical root')
  assert.equal(roots, '0x000F3df6D732807Ef1319fB7B8bB8522d0Beac02', 'Beacon roots address mismatch')
  console.log(`  RocketStorage: ${storage}\n  Slots per historical root: ${historicalRoot}\n  Beacon roots: ${roots}`)
  const forks = ['Altair', 'Bellatrix', 'Capella', 'Deneb', 'Electra', 'Fulu', 'Gloas']
  for (const [i, fork] of forks.entries()) {
    const epoch = network.forkEpochs[i]
    const expected = epoch * 32
    assert(slots[i].eq(expected), `${fork} slot mismatch: expected ${expected}, got ${slots[i]}`)
    console.log(`  ${fork}: slot ${slots[i]} (epoch ${epoch})`)
  }
}

async function main () {
  const { NETWORK, ETH_RPC, ROCKET_STORAGE, ETHERSCAN_API_KEY } = process.env
  if (!Object.hasOwn(networks, NETWORK)) throw new Error('Set NETWORK to mainnet or hoodi')
  if (!ETH_RPC || !ETHERSCAN_API_KEY) throw new Error('Set ETH_RPC and ETHERSCAN_API_KEY')
  const network = networks[NETWORK]
  assert.equal(ethers.utils.getAddress(ROCKET_STORAGE), network.storage, 'Wrong ROCKET_STORAGE for ' + NETWORK)
  const provider = new ethers.providers.JsonRpcProvider(ETH_RPC)
  assert.equal((await provider.getNetwork()).chainId, network.chainId, 'RPC network mismatch')
  console.log(`Checking Rocket Pool v1.4.1 on ${NETWORK}`)

  const upgradeArtifact = readArtifact(upgradeName)
  const upgrade = new ethers.Contract(network.upgrade, upgradeArtifact.abi, provider)
  assert.equal(await upgrade.getRocketStorageAddress(), network.storage, 'Upgrade RocketStorage mismatch')
  const upgradeArgs = [network.storage]
  const contracts = [{ name: upgradeName, address: network.upgrade, args: upgradeArgs }]
  for (const name of replacements) {
    const key = name[0].toLowerCase() + name.slice(1)
    const address = await upgrade[key + 'Address']()
    const compressed = await upgrade[key + 'Abi']()
    const abi = JSON.parse(inflateSync(Buffer.from(compressed, 'base64')).toString('utf8'))
    assert.deepEqual(abi, readArtifact(name).abi, `Stored ABI mismatch for ${name}`)
    upgradeArgs.push(address, compressed)
    const args = [network.storage]
    if (name === 'BeaconStateVerifier') {
      const { slotsPerHistoricalRoot, forkSlots, beaconRoots } = beaconChains[NETWORK]
      args.push(slotsPerHistoricalRoot, forkSlots, beaconRoots)
    }
    contracts.push({ name, address, args })
  }

  for (const { name, address, args } of contracts) {
    const hash = network.transactions[name]
    const [tx, receipt, code] = await Promise.all([
      provider.getTransaction(hash), provider.getTransactionReceipt(hash), provider.getCode(address)
    ])
    assert(tx && receipt && receipt.status === 1, `Missing or failed deployment for ${name}`)
    assert.equal(receipt.contractAddress, address, `Deployment address mismatch for ${name}`)
    assert(code !== '0x', `No code at ${address}`)
    const artifact = readArtifact(name)
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode)
    if (name === 'BeaconStateVerifier') {
      assert(tx.data.startsWith(factory.bytecode), 'BeaconStateVerifier creation bytecode mismatch')
      checkVerifierConstructor(network, factory, tx.data)
    }
    const expected = factory.getDeployTransaction(...args).data
    assert(tx.data === expected, `Creation bytecode or constructor arguments differ for ${name}`)

    const dir = path.join('rocketpool/artifacts', sources[name])
    const debug = require(path.resolve(dir, name + '.dbg.json'))
    const build = require(path.resolve(dir, debug.buildInfo))
    const metadata = JSON.parse(build.output.contracts[sources[name]][name].metadata)
    await checkSources(network, name, address, Object.keys(metadata.sources))
    console.log(`✔ ${name} at ${address} matches v1.4.1`.green)
  }
  console.log('✔ Verification successful'.green)
}

main().catch(error => {
  console.error(error.message.red)
  process.exitCode = 1
})
