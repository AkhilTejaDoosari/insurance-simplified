/** After a release, a page the browser kept asks for a file that is gone, and cannot start.
 *  This small script stands in the page itself: it loads the newest page, once a minute at
 *  most, and never once the visitor has done something on the page. */
export const RELOAD_OLD_PAGE = `addEventListener("error",function(e){
var t=e.target;if(!t||t.tagName!=="SCRIPT"||String(t.src).indexOf("/_next/static/")<0)return;
if(navigator.userActivation&&navigator.userActivation.hasBeenActive)return;
try{var k="reloaded-old-page",n=Date.now();if(n-Number(sessionStorage.getItem(k)||0)<60000)return;
sessionStorage.setItem(k,String(n))}catch(x){return}
location.reload()},true)`;
