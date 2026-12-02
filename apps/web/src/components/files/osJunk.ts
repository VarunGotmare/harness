// Files the system leaves in folders. Nobody put them there.
const OS_JUNK = /^(?:\.DS_Store|\.localized|\._.+|Icon\r|Thumbs\.db|ehthumbs\.db|desktop\.ini)$/i;

export const isOsJunk = (path: string) => OS_JUNK.test(path.slice(path.lastIndexOf("/") + 1));
