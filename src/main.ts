/* =========================================
   VSLXPED — JACERS DEVELOPMENT
   Made from an idea. Built with persistence.
   ========================================= */
import './style.css'
import * as myCode from './myCode'

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js");
}
// hi
myCode.startApp()

