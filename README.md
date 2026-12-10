# Carteira

Carteira cripto para Windows e Mac. Funciona com Bitcoin e com as redes EVM: BSC, Ethereum, Arbitrum, Base e Polygon.

- Uma frase de 12 palavras gera tudo: endereço EVM no padrão da MetaMask (BIP44) e endereço Bitcoin SegWit nativo, bc1q (BIP84).
- A frase fica criptografada só no computador, com AES-256-GCM e uma chave derivada da senha (scrypt). Nunca vai para a internet.
- Dá para enviar e receber BTC, BNB, ETH, POL, USDT, USDC, BTCB e qualquer token ERC-20 adicionado pelo contrato.
- Mostra o histórico e o saldo em R$ (preços do CoinGecko).
- Aceita várias carteiras: dá para criar ou importar mais de uma frase, e adicionar carteiras **só de visualização** com endereço EVM, endereço Bitcoin ou zpub.
- Faz **trocas entre redes** pelo THORChain, sem custódia (ex.: BNB → BTC nativo), com proteção de preço de 1%.
- Avisa quando sai uma versão nova e leva direto ao download.

## Baixar

Os instaladores ficam na página **Releases** deste repositório. Eles são gerados sozinhos pelo GitHub Actions a cada atualização.

- **Windows**: `Carteira-…-win-x64.exe`. Se aparecer o aviso do SmartScreen, clique em "Mais informações" e depois em "Executar assim mesmo".
- **Mac com chip Apple (M1, M2…)**: `Carteira-…-mac-arm64.dmg`. Para Mac com Intel: `Carteira-…-mac-x64.dmg`.
  - Arraste o app para Aplicativos. Na primeira vez que abrir, o macOS vai bloquear.
  - Para liberar: vá em Ajustes do Sistema → Privacidade e Segurança → "Abrir mesmo assim".
  - Se ainda assim aparecer "está danificado", rode no Terminal: `xattr -cr /Applications/Carteira.app`

## Desenvolvimento

```bash
npm install
npm start   # abre o app
npm test    # testes de endereços, cofre e assinatura
```

## Onde ficam os dados

| Sistema | Pasta |
|---|---|
| Windows | `%APPDATA%\Carteira\carteira\` |
| Mac | `~/Library/Application Support/Carteira/carteira/` |

- `vault.json` guarda a frase criptografada.
- `config.json` guarda as preferências, os tokens adicionados e os envios feitos.
