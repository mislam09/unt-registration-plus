// Extension pages, workers and content scripts have an extension ID. The website has none, even in a
// browser where some extension may message it.
export const inExtension = typeof chrome !== 'undefined' && !!chrome.runtime?.id

// The builds set this to a checked address (extension/api-base.mjs). A web build serves the website
// and the extension's planner alike, so the choice between them is made here at run time.
const builtFor: string = import.meta.env.VITE_API_BASE

/** Where API routes start: the extension's configured service, or the website's own origin. */
export const apiRoot = inExtension ? builtFor : '/api/v1'

/** The website's origin for the extension. Empty on the website, whose links stay on its own host. */
const site = inExtension ? new URL(builtFor).origin : ''

/** Pages of the public website, which the service's origin serves beside the API. */
export const pages = {
  home: site + '/',
  planner: site + '/planner',
  privacy: site + '/privacy',
  legal: site + '/legal',
  gradeData: site + '/legal#grade-data',
  support: site + '/support',
  update: site + '/support#update',
}

/** The extension's page in the Chrome Web Store. */
export const storePage = 'https://chromewebstore.google.com/detail/cdadjcjfpbaajpdhpnjpolccbkmgnkna'

export const repository = 'https://github.com/mislam09/unt-registration-plus'
export const issues = repository + '/issues'
export const contact = 'mohammadislam5@my.unt.edu'

/** Where myUNT offers class search without signing in. */
export const classSearch = 'https://my.unt.edu/psc/ps/EMPLOYEE/SA/c/NUI_FRAMEWORK.PT_LANDINGPAGE.GBL'

/** The credit beside grades. It links to `pages.gradeData`, which names each release. */
export const gradeCredit = 'Source: UNT public records'
