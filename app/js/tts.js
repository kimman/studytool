/* 语音朗读：封装浏览器自带的 speechSynthesis（iPad Safari / Chrome / Edge 都支持）。 */
(function (root) {
  'use strict';
  const synth = root.speechSynthesis;
  let voices = [];

  function loadVoices() { voices = synth ? synth.getVoices() : []; }
  if (synth) {
    loadVoices();
    synth.onvoiceschanged = loadVoices;
  }

  function pickVoice(lang) {
    const base = lang.slice(0, 2);
    const list = voices.filter((v) => v.lang.replace('_', '-').startsWith(base));
    // 中文优先普通话（排除粤语、台湾），英语优先美式
    const prefer = base === 'zh' ? ['zh-CN', 'zh-Hans'] : ['en-US', 'en-GB'];
    for (const p of prefer) {
      const v = list.find((x) => x.lang.replace('_', '-') === p && x.localService) || list.find((x) => x.lang.replace('_', '-') === p);
      if (v) return v;
    }
    return list[0] || null;
  }

  /** 朗读一段文字，读完 resolve。iOS 偶尔不触发 onend，用超时兜底。 */
  function speak(text, lang, rate) {
    return new Promise((resolve) => {
      if (!synth || !text) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      u.rate = rate || 0.8;
      const v = pickVoice(lang);
      if (v) u.voice = v;
      let done = false;
      const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(); } };
      const timer = setTimeout(finish, 2500 + text.length * 700 / u.rate);
      u.onend = finish;
      u.onerror = finish;
      synth.speak(u); // 必须在点击事件里同步调用第一次，iOS 才允许发声
    });
  }

  function cancel() { if (synth) synth.cancel(); }

  root.TTS = { speak, cancel, supported: !!synth, hasVoice: (lang) => !!pickVoice(lang) };
})(window);
