// Assinatura "ad-hoc" no Mac: sem ela, Macs com chip Apple dizem que o app está danificado.
// Não substitui a assinatura paga da Apple (Developer ID), só deixa o app abrir pelo "Abrir mesmo assim".
const { execFileSync } = require('child_process');
const path = require('path');
exports.default = async (ctx) => {
  if (ctx.electronPlatformName !== 'darwin') return;
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
