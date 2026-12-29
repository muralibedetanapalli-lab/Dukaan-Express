/** The PC app's installer. The "Windows app" workflow builds it and puts it on a release; raise this with desktop/package.json. */
export const WINDOWS_APP_VERSION = "1.0.0";
export const WINDOWS_APP_FILE = `https://github.com/muralibedetanapalli-lab/dukaan-express/releases/download/windows-v${WINDOWS_APP_VERSION}/Dukaan-Partner-Setup-${WINDOWS_APP_VERSION}.exe`;
/** What pages link to: our own address, so the file can move without breaking links. */
export const WINDOWS_APP_LINK = "/download/windows";
