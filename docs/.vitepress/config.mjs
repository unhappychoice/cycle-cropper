const repository = "https://github.com/unhappychoice/cycle-cropper";

export default {
    title: "cycle-cropper",
    base: "/cycle-cropper/",
    themeConfig: {
        sidebar: [
            { text: "Getting started", link: "/getting-started" },
            { text: "API reference", link: "/api" },
            { text: "FAQ and troubleshooting", link: "/troubleshooting" },
            { text: "Architecture", link: "/architecture" }
        ],
        socialLinks: [{ icon: "github", link: repository }]
    },
    markdown: {
        config(md) {
            // Links outside docs/ point to repository files on GitHub Pages.
            const normalize = md.normalizeLink;
            md.normalizeLink = url => normalize(url.replace(/^\.\.\//, `${repository}/blob/master/`));
        }
    }
};
