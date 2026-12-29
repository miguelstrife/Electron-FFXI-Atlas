const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');

module.exports = {
  packagerConfig: {
    asar: true,
    executableName: 'ffxi-atlas',
    // App icon (issue #66): electron-packager resolves the platform
    // file from this base path — assets/icon.icns (macOS),
    // assets/icon.ico (Windows), assets/icon.png (Linux). Without it
    // every build shipped with Electron's default icon.
    icon: './assets/icon',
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
    // maker-rpm removed for v1.1.0: rpmbuild fails in %install with
    // electron-installer-redhat 3.4.0 on current ubuntu-latest (#38).
    // Linux ships .deb + .zip until the maker is restored.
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
