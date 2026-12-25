// Check for code updates without clearing the user's library, preferences or image cache.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js', {updateViaCache:'none'}).then(registration=>{
    let checked=Date.now();
    const check=()=>{if(document.visibilityState==='visible'&&Date.now()-checked>=60000){checked=Date.now();void registration.update().catch(console.error);}};
    window.addEventListener('pageshow',check);
    document.addEventListener('visibilitychange',check);
    window.addEventListener('online',check);
  }).catch(console.error);
}
