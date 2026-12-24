const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');

module.exports = {
  packagerConfig: {
    asar: true,
    executableName: 'ffxi-atlas',
    // data-future/ holds JSON the app does not use yet (see data/README.md);
    // keep it out of the packaged build, both from the app copy (this
    // ignore rule) and from extraResource below (it only copies ./data).
    ignore: [/^\/data-future($|\/)/],
     extraResource: [
      './assets',
      './data',
      './scripts',
    ],
  },
  publishers: [
    {
      name: '@electron-forge/publisher-github',
      config: {
        repository: {
          owner: 'miguelstrife',
          name: 'Electron-FFXI-Atlas',
        },
        prerelease: false,
        draft: true,
      },
    },
  ],
  rebuildConfig: {},
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      config: {
        name: 'ffxi-atlas',
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['win32', 'darwin', 'linux'],
    },
    {
      name: '@electron-forge/maker-deb',
      config: {
        // The packaged binary is named by packagerConfig.executableName
        // ('ffxi-atlas'); the Linux makers default to package.json's
        // name and fail to find the binary without this (issue #35).
        options: { bin: 'ffxi-atlas' },
      },
    },
    {
      name: '@electron-forge/maker-rpm',
      config: {
        options: { bin: 'ffxi-atlas' },
      },
    },
  ],
  plugins: [
    {
      name: '@electron-forge/plugin-auto-unpack-natives',
      config: {},
    },
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};
