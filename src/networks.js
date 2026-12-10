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

// Solana: endereço igual ao do Phantom (m/44'/501'/0'/0')
const SOL = {
  key: 'solana', name: 'Solana', native: 'SOL', decimals: 9,
  rpcs: ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'],
  explorer: 'https://solscan.io',
  path: "m/44'/501'/0'/0'",
  tokens: [
    { symbol: 'USDC', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
    { symbol: 'USDT', address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6 },
  ],
  wsol: 'So11111111111111111111111111111111111111112',
  jupiter: { free: 'https://lite-api.jup.ag/swap/v1', keyed: 'https://api.jup.ag/swap/v1' },
};

const BTC = {
  key: 'bitcoin', name: 'Bitcoin', native: 'BTC', decimals: 8,
  apis: ['https://mempool.space/api', 'https://blockstream.info/api'],
  explorer: 'https://mempool.space',
};

// Símbolo -> id no CoinGecko (preço em R$)
const PRICE_IDS = {
  BTC: 'bitcoin', BTCB: 'bitcoin', ETH: 'ethereum', BNB: 'binancecoin',
  POL: 'polygon-ecosystem-token', USDT: 'tether', USDC: 'usd-coin', SOL: 'solana',
};

// Trocas entre redes pelo THORChain (sem custódia)
const THOR = {
  apis: ['https://gateway.liquify.com/chain/thorchain_api', 'https://thornode.ninerealms.com'],
  chains: { BTC: 'bitcoin', BSC: 'bsc', ETH: 'ethereum', BASE: 'base' },
  toleranceBps: 100, // proteção de preço: até 1%; acima disso a troca é devolvida
  gasReserve: { bsc: '0.002', ethereum: '0.004', base: '0.0003', arbitrum: '0.0003', polygon: '0.3' },
  tracker: 'https://runescan.io/tx',
};

// NEAR Intents (1Click API): cotação de vários market makers, depósito simples
const NEAR = {
  api: 'https://1click.chaindefuser.com/v0',
  chains: { bitcoin: 'btc', bsc: 'bsc', ethereum: 'eth', arbitrum: 'arb', base: 'base', polygon: 'pol', solana: 'sol' },
  slippageBps: 100,
  explorer: 'https://explorer.near-intents.org/transactions',
};

// DEX na mesma rede. Endereços das documentações oficiais da Uniswap (v3) e PancakeSwap (Router V2).
const DEX = {
  slippageBps: 50, // 0,5%
  uniswap: {
    fees: [100, 500, 3000, 10000],
    nets: {
      ethereum: { quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e', router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45', wrapped: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' },
      arbitrum: { quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e', router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45', wrapped: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1' },
      polygon: { quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e', router: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45', wrapped: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270' },
      base: { quoter: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a', router: '0x2626664c2603336E57B271c5C0b26F421741e481', wrapped: '0x4200000000000000000000000000000000000006' },
      bsc: { quoter: '0x78D78E420Da98ad378D7799bE8f4AF69033EB077', router: '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2', wrapped: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c' },
    },
  },
  pancake: {
    nets: { bsc: { router: '0x10ED43C718714eb63d5aA57B78B54704E256024E', wrapped: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c' } },
  },
};

module.exports = { EVM, BTC, SOL, PRICE_IDS, THOR, NEAR, DEX };
