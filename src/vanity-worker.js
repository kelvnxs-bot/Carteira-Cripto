// Gerador de endereço personalizado: sorteia frases de 12 palavras até o endereço EVM
// (m/44'/60'/0'/0/0, o mesmo da MetaMask) começar com o prefixo pedido. Roda num processo separado.

const crypto = require('crypto');
const { ethers } = require('ethers');
const ecc = require('@bitcoinerlab/secp256k1');
const { BIP32Factory } = require('bip32');

const bip32 = BIP32Factory(ecc);
const port = process.parentPort; // Electron utilityProcess
const send = (m) => (port ? port.postMessage(m) : process.send && process.send(m));

function run(prefix) {
  prefix = String(prefix).toLowerCase();
  if (!/^[0-9a-f]{1,8}$/.test(prefix)) { send({ type: 'error', message: 'prefixo inválido' }); return; }
  const salt = Buffer.from('mnemonic', 'utf8');
  let n = 0, last = Date.now();
  const loop = () => {
    const until = Date.now() + 200;
    while (Date.now() < until) {
      const phrase = ethers.Mnemonic.fromEntropy(crypto.randomBytes(16)).phrase;
      const seed = crypto.pbkdf2Sync(Buffer.from(phrase.normalize('NFKD'), 'utf8'), salt, 2048, 64, 'sha512');
      const node = bip32.fromSeed(seed).derivePath("m/44'/60'/0'/0/0");
      const addr = ethers.keccak256(ecc.pointCompress(node.publicKey, false).slice(1)).slice(-40);
      n++;
      if (addr.startsWith(prefix)) {
        send({ type: 'progress', n }); n = 0;
        send({ type: 'found', phrase, address: ethers.getAddress('0x' + addr) });
        return;
      }
    }
    if (Date.now() - last > 500) { send({ type: 'progress', n }); n = 0; last = Date.now(); }
    setImmediate(loop);
  };
  loop();
}

const onMsg = (m) => { const d = m && m.data !== undefined ? m.data : m; if (d && d.type === 'start') run(d.prefix); };
if (port) port.on('message', onMsg); else process.on('message', onMsg);
