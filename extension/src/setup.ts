/**
 * Opens the welcome page, which holds the data notice, after a fresh install. Updates stay silent:
 * the popup and the planner show a notice that needs a new answer. Call it as the worker starts,
 * because Chrome drops an event whose listener is added later.
 */
export function welcomeOnInstall() {
  chrome.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') void chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html') })
  })
}
