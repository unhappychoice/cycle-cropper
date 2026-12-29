export const isCrossOriginImage = ({ protocol, origin }: URL, document: Document): boolean =>
    (protocol === "http:" || protocol === "https:") && origin !== document.location?.origin;

export const appendTimestamp = (url: URL): void => {
    url.search += `${url.search ? "&" : "?"}timestamp=${Date.now()}`;
};
