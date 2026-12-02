const fs = require('node:fs/promises');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const buildDirectory = path.join(projectRoot, 'dist');
const publicDirectory = path.join(projectRoot, 'public');
const builtIndex = path.join(buildDirectory, 'index.html');
const builtAssets = path.join(buildDirectory, 'app-assets');
const deployedAssets = path.join(publicDirectory, 'app-assets');

async function copyBuiltSpaToPublic() {
  await fs.access(builtIndex);
  await fs.access(builtAssets);
  await fs.rm(deployedAssets, { recursive: true, force: true });
  await fs.cp(builtAssets, deployedAssets, { recursive: true });
  await fs.copyFile(builtIndex, path.join(publicDirectory, 'app.html'));
}

copyBuiltSpaToPublic().catch(() => {
  process.stderr.write('Could not publish the Vite SPA assets to public/. Run npm run build and check the Vite output.\n');
  process.exitCode = 1;
});
