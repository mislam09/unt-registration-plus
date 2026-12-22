/**
 * A course title as the search results write it, without what a few have after it, as in "Criminology.
 * 3600. Criminology" and "World Theatre After 1700." The period of "U.S." stays.
 */
export const resultTitle = (text) => text.replace(/(?<!\.[A-Z])\.(?: \d{4}\. .*)?$/, '')
