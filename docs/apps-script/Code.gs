// Google Apps Script wrapper for study.ai. Serves a page that frames the
// live Vercel app. No keys or app logic live here.
function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('study.ai')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
