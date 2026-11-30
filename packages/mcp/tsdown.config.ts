import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: { index: 'src/index.ts', bin: 'src/bin.ts' },
  format: ['esm'],
  dts: {
    sourcemap: true,
  },
  clean: true,
  fixedExtension: false,
  platform: 'node',
  sourcemap: true,
});
