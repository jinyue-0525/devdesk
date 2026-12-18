// 在页面画出来之前定好深色还是浅色，避免先亮后暗地闪一下
(() => {
  const saved = JSON.parse(localStorage.getItem('devdesk.theme')) ?? 'system';
  document.documentElement.dataset.theme = saved === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : saved;
})();
