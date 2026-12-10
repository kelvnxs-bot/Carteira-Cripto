// Redes suportadas e tokens padrão.
// Endereços de contrato conferidos com checksum EIP-55 nos testes (test/test.js).

const EVM = {
  bsc: {
    key: 'bsc', name: 'BSC', chainId: 56, native: 'BNB', decimals: 18,
    rpcs: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org'],
    explorer: 'https://bscscan.com', blockscout: null, eip1559: false,
    tokens: [
      { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
      { symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
      { symbol: 'BTCB', address: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', decimals: 18 },
    ],
  },
  ethereum: {
    key: 'ethereum', name: 'Ethereum', chainId: 1, native: 'ETH', decimals: 18,
    rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.llamarpc.com'],
    explorer: 'https://etherscan.io', blockscout: 'https://eth.blockscout.com', eip1559: true,
    tokens: [
      { symbol: 'USDT', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
      { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
    ],
  },
  arbitrum: {
    key: 'arbitrum', name: 'Arbitrum', chainId: 42161, native: 'ETH', decimals: 18,
    rpcs: ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'],
    explorer: 'https://arbiscan.io', blockscout: 'https://arbitrum.blockscout.com', eip1559: true, l2: true,
    tokens: [
      { symbol: 'USDT', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', decimals: 6 },
      { symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
    ],
  },
  base: {
    key: 'base', name: 'Base', chainId: 8453, native: 'ETH', decimals: 18,
    rpcs: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org'],
    explorer: 'https://basescan.org', blockscout: 'https://base.blockscout.com', eip1559: true, l2: true,
    tokens: [
      { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
    ],
  },
  polygon: {
    key: 'polygon', name: 'Polygon', chainId: 137, native: 'POL', decimals: 18,
    rpcs: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon-rpc.com'],
    explorer: 'https://polygonscan.com', blockscout: 'https://polygon.blockscout.com', eip1559: true,
    tokens: [
      { symbol: 'USDT', address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', decimals: 6 },
      { symbol: 'USDC', address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 },
    ],
  },
};

const BTC = {
  key: 'bitcoin', name: 'Bitcoin', native: 'BTC', decimals: 8,
  apis: ['https://mempool.space/api', 'https://blockstream.info/api'],
  explorer: 'https://mempool.space',
};

// Símbolo -> id no CoinGecko (preço em R$)
const PRICE_IDS = {
  BTC: 'bitcoin', BTCB: 'bitcoin', ETH: 'ethereum', BNB: 'binancecoin',
  POL: 'polygon-ecosystem-token', USDT: 'tether', USDC: 'usd-coin',
};

// Trocas entre redes pelo THORChain (sem custódia)
const THOR = {
  apis: ['https://gateway.liquify.com/chain/thorchain_api', 'https://thornode.ninerealms.com'],
  chains: { BTC: 'bitcoin', BSC: 'bsc', ETH: 'ethereum', BASE: 'base' },
  toleranceBps: 100, // proteção de preço: até 1%; acima disso a troca é devolvida
  gasReserve: { bsc: '0.002', ethereum: '0.004', base: '0.0003' },
  tracker: 'https://runescan.io/tx',
};

module.exports = { EVM, BTC, PRICE_IDS, THOR };
