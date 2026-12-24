require('@fhevm/hardhat-plugin');

module.exports = {
  solidity: { version: '0.8.30', settings: { evmVersion: 'cancun' } },
  networks: { hardhat: { chainId: 31337, hardfork: 'cancun', accounts: { count: 66 } } },
  mocha: { timeout: 90000 }
};
