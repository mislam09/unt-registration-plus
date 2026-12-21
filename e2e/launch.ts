/**
 * Chromium's arguments for running the built extension. The tests answer every myUNT page from a
 * fixture, but Chromium still connects to the host of each address it visits. Unless LIVE_MYUNT=1
 * asks for the real pages, my.unt.edu does not resolve, so a run sends the university nothing.
 */
export const extensionArgs = (folder: string) => [
  '--disable-extensions-except=' + folder,
  '--load-extension=' + folder,
  ...(process.env.LIVE_MYUNT === '1' ? [] : ['--host-resolver-rules=MAP my.unt.edu ~NOTFOUND']),
]
