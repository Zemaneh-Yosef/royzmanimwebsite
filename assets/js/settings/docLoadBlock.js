// @ts-check

// The wide sidebar (settings/siteLoad.js), on before the sidebar is drawn
try {
    if (localStorage.getItem("sidebarWide") === "true")
        document.documentElement.classList.add("sidebar-wide");
} catch (e) { /* storage blocked: the slim sidebar */ }

// Things no polyfill can supply (see _includes/polyfills.html for the ones that can)
if (typeof BigInt !== "function" || !("noModule" in HTMLScriptElement.prototype) || !("Intl" in window) || typeof Intl.supportedValuesOf !== "function" || !Intl.supportedValuesOf('calendar').includes('hebrew')) {
    var modal = document.getElementById("unsupportedModal");
    if (modal) {
        // _includes/dialogs/not-supported.html: its look needs only the library's stylesheet
        modal.hidden = false;
        document.documentElement.classList.add("has-dialog");
    }
} else {
    var queryString = window.location.search;
    var urlParams = new URLSearchParams(queryString);

    /** @param {string} param */
    var settingsURLOverride = (param) => urlParams.get(param) || localStorage.getItem(param);

    var settings = Object.freeze({
        /** @returns {'he'|'en'|'he-Latn'} */
        language: function () {
            // a classic script, so it can't import misc/language.js: the same old-value map as legacyLanguages there
            var savedLanguage = settingsURLOverride("zmanimLanguage");
            savedLanguage = { hb: 'he', 'en-et': 'he-Latn' }[savedLanguage] || savedLanguage;
            if (['he', 'he-Latn', 'en'].includes(savedLanguage))
                // @ts-ignore
                return savedLanguage

            if (window.navigator && window.navigator.languages) {
                const languagePartOfOptions = window.navigator.languages.find(language => /^(he|iw|en)(-|$)/i.test(language))
                if (languagePartOfOptions) {
                    return /^en/i.test(languagePartOfOptions) ? 'en' : 'he'
                }
            }

            return 'he';
        }
    })

    function handleLanguage(zmanimLanguage = settings.language()) {
        switch (zmanimLanguage) {
            case 'he':
            default: {
                document.body.classList.remove("lang-en", "lang-he-Latn");
                document.body.classList.add("lang-he");

                document.body.dir = "rtl";
                break;
            } case 'he-Latn': {
                document.body.classList.remove("lang-he", "lang-en");
                document.body.classList.add("lang-he-Latn");

                document.body.dir = "ltr"
                break;
            } case 'en': {
                document.body.classList.remove("lang-he", "lang-he-Latn");
                document.body.classList.add("lang-en");

                document.body.dir = "ltr"
                break;
            }
        }
    }

    handleLanguage();
}