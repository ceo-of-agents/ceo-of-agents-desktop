// The Git for Windows the app installs, pinned: the SHA-256 below is the check of the download.
// To move to a newer release: open https://api.github.com/repos/git-for-windows/git/releases/tags/<tag>, take `size` and
// `digest` (sha256) of the two `Git-<version>-<arch>.exe` assets (the installer, not the portable or MinGit ones), and
// change `version` and both entries together.
export interface GitInstaller {
  name: string;
  size: number;
  sha256: string;
}

const version = '2.56.1.windows.2';

export const GIT_FOR_WINDOWS: { version: string; baseUrl: string; x64: GitInstaller; arm64: GitInstaller } = {
  version,
  baseUrl: `https://github.com/git-for-windows/git/releases/download/v${version}`,
  x64: { name: 'Git-2.56.1.2-64-bit.exe', size: 75244576, sha256: '4666c08263a3d9e2b2631cc27a4b4b4fac67ce9815470b8fe10219dc09bd8b1f' },
  arm64: { name: 'Git-2.56.1.2-arm64.exe', size: 72881112, sha256: '5ff5bb442ad5cfead030b4a3e490dc7e7d74b83f3a6b1ed85c8e66529c36cbff' },
};

/** Where the release address redirects to, and nothing else. */
export const GIT_DOWNLOAD_HOSTS = ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'] as const;
