/**
 * voice.js — 录音 + 微信语音气泡 + 中英混排识别 + 中文译英括号 + AI 回复
 */
(function () {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const FAIL_TEXT = '未识别到文字';
    const CHINESE_RE = /[\u4e00-\u9fa5]+/g;
    const RECOG_WAIT_MS = 6000;
    const translationCache = new Map();

    const LOCAL_DICT = {
        '食物': 'food', '你好': 'hello', '今天': 'today', '天气': 'weather',
        '很好': 'very good', '咖啡': 'coffee', '谢谢': 'thank you', '再见': 'goodbye',
        '早上好': 'good morning', '晚上好': 'good evening', '水': 'water', '茶': 'tea',
        '一杯': 'a cup of', '想要': 'want', '请': 'please'
    };

    document.addEventListener('DOMContentLoaded', init);

    function init() {
        const recordBtn = document.getElementById('btn-voice');
        const chatArea = document.getElementById('chat-area');
        if (!recordBtn || !chatArea) return;

        injectStyles();

        let container = document.getElementById('voice-message-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'voice-message-container';
            container.className = 'voice-message-container';
            chatArea.appendChild(container);
        }

        ensureBracketAnimation(recordBtn);

        let isRecording = false;
        let mediaRecorder = null;
        let mediaStream = null;
        let audioChunks = [];
        let recognition = null;
        let recordStartTime = 0;
        let activeSessionId = 0;

        let persistedPrefix = '';
        let collectedTranscript = '';

        let recognitionFinished = false;
        let audioReady = false;
        let pendingAudio = null;
        let sessionCompleted = false;
        let recognitionTimeout = null;

        recordBtn.addEventListener('click', onRecordClick);

        function abortRecognition() {
            if (!recognition) return;
            const inst = recognition;
            recognition = null;
            inst.onresult = null;
            inst.onend = null;
            inst.onerror = null;
            try { inst.abort(); } catch { /* ignore */ }
        }

        function onRecordClick() {
            if (isRecording) stopRecording();
            else startRecording();
        }

        async function startRecording() {
            if (!navigator.mediaDevices?.getUserMedia) {
                alert('当前浏览器不支持录音');
                return;
            }

            clearTimeout(recognitionTimeout);
            abortRecognition();
            releaseMediaStream();

            try {
                mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            } catch {
                alert('无法访问麦克风，请检查权限');
                return;
            }

            activeSessionId += 1;
            const sessionId = activeSessionId;

            isRecording = true;
            sessionCompleted = false;
            audioChunks = [];
            persistedPrefix = '';
            collectedTranscript = '';
            recognitionFinished = !SpeechRecognition;
            audioReady = false;
            pendingAudio = null;

            setButtonState(recordBtn, 'recording');

            mediaRecorder = new MediaRecorder(mediaStream);
            mediaRecorder.ondataavailable = (e) => {
                if (e.data.size > 0) audioChunks.push(e.data);
            };
            mediaRecorder.onstop = () => onAudioReady(sessionId);
            mediaRecorder.start(1000);
            recordStartTime = Date.now();

            startSpeechRecognition(sessionId);
        }

        function startSpeechRecognition(sessionId) {
            if (!SpeechRecognition) return;

            recognition = new SpeechRecognition();
            recognition.continuous = true;
            recognition.interimResults = true;
            recognition.lang = 'en-US';
            recognition.maxAlternatives = 1;

            recognition.onresult = (event) => {
                if (sessionId !== activeSessionId) return;
                let sessionText = '';
                for (let i = 0; i < event.results.length; i++) {
                    sessionText += event.results[i][0].transcript;
                }
                collectedTranscript = (persistedPrefix + sessionText).trim();
            };

            recognition.onerror = (event) => {
                if (sessionId !== activeSessionId) return;
                if (event.error === 'aborted' || event.error === 'no-speech') return;
                console.warn('speech error:', event.error);
            };

            recognition.onend = () => {
                if (sessionId !== activeSessionId) return;
                if (isRecording) {
                    persistedPrefix = collectedTranscript;
                    try { recognition.start(); } catch { /* 已在运行 */ }
                    return;
                }
                markRecognitionDone(sessionId);
            };

            try {
                recognition.start();
            } catch (err) {
                console.warn('speech start failed:', err);
                markRecognitionDone(sessionId);
            }
        }

        function markRecognitionDone(sessionId) {
            if (sessionId !== activeSessionId || recognitionFinished) return;
            recognitionFinished = true;
            clearTimeout(recognitionTimeout);
            maybeCompleteSession(sessionId);
        }

        function stopRecording() {
            if (!isRecording) return;
            const sessionId = activeSessionId;
            isRecording = false;
            setButtonState(recordBtn, 'ended');
            setTimeout(() => {
                if (!isRecording) setButtonState(recordBtn, 'default');
            }, 400);

            const durationSec = Math.max(1, Math.round((Date.now() - recordStartTime) / 1000));
            pendingAudio = { durationSec, sessionId };

            if (mediaRecorder && mediaRecorder.state !== 'inactive') {
                mediaRecorder.stop();
            } else {
                onAudioReady(sessionId);
            }

            if (recognition) {
                try { recognition.stop(); } catch { markRecognitionDone(sessionId); }
            } else {
                markRecognitionDone(sessionId);
            }

            recognitionTimeout = setTimeout(() => markRecognitionDone(sessionId), RECOG_WAIT_MS);
        }

        function releaseMediaStream() {
            if (mediaStream) {
                mediaStream.getTracks().forEach((t) => t.stop());
                mediaStream = null;
            }
        }

        function onAudioReady(sessionId) {
            if (sessionId !== activeSessionId) return;
            const blob = audioChunks.length
                ? new Blob(audioChunks, { type: 'audio/webm' })
                : null;
            pendingAudio = {
                ...pendingAudio,
                url: blob ? URL.createObjectURL(blob) : null,
                durationSec: pendingAudio?.durationSec ?? 1,
                sessionId
            };
            audioReady = true;
            maybeCompleteSession(sessionId);
        }

        async function maybeCompleteSession(sessionId) {
            if (sessionId !== activeSessionId) return;
            if (sessionCompleted || !audioReady || !recognitionFinished || !pendingAudio) return;
            if (pendingAudio.sessionId !== sessionId) return;
            sessionCompleted = true;
            clearTimeout(recognitionTimeout);
            abortRecognition();

            const raw = collectedTranscript.trim();
            const audioPayload = { ...pendingAudio };
            pendingAudio = null;
            audioReady = false;
            recognitionFinished = false;

            const wrap = createVoiceBubbleShell(audioPayload);
            container.appendChild(wrap.el);
            requestAnimationFrame(() => wrap.el.classList.add('slide-in'));

            let displayText = FAIL_TEXT;
            try {
                if (raw) {
                    wrap.textEl.textContent = '识别处理中…';
                    displayText = CHINESE_RE.test(raw)
                        ? await addTranslation(raw)
                        : raw;
                }
            } catch {
                displayText = raw || FAIL_TEXT;
            }

            wrap.textEl.textContent = displayText;
            setupAudioPlayback(wrap.bar, audioPayload.url);
            wrap.el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

            appendAiReply(chatArea, raw, displayText);

            releaseMediaStream();
            persistedPrefix = '';
            collectedTranscript = '';
            recognition = null;
        }

        function createVoiceBubbleShell({ durationSec, url }) {
            const wrap = document.createElement('div');
            wrap.className = 'wx-voice-msg';

            const bar = document.createElement('div');
            bar.className = 'wx-voice-bar';
            bar.setAttribute('role', 'button');
            bar.setAttribute('aria-label', '播放语音');
            bar.tabIndex = 0;

            const waves = document.createElement('span');
            waves.className = 'wx-voice-waves';
            waves.innerHTML = '<i></i><i></i><i></i>';

            const duration = document.createElement('span');
            duration.className = 'wx-voice-duration';
            duration.textContent = durationSec + '"';

            bar.appendChild(waves);
            bar.appendChild(duration);

            const textEl = document.createElement('div');
            textEl.className = 'wx-voice-text';
            textEl.textContent = '识别处理中…';

            wrap.appendChild(bar);
            wrap.appendChild(textEl);
            if (!url) bar.classList.add('no-audio');

            return { el: wrap, bar, textEl };
        }

        function setupAudioPlayback(bar, audioUrl) {
            if (!audioUrl) return;

            const audio = new Audio(audioUrl);
            let playing = false;

            bar.addEventListener('click', () => {
                if (playing) { audio.pause(); return; }
                document.querySelectorAll('.wx-voice-bar.playing').forEach((el) => {
                    el.classList.remove('playing');
                    el._audio?.pause();
                });
                audio.play();
            });

            bar._audio = audio;
            audio.addEventListener('play', () => { playing = true; bar.classList.add('playing'); });
            audio.addEventListener('pause', () => { playing = false; bar.classList.remove('playing'); });
            audio.addEventListener('ended', () => { playing = false; bar.classList.remove('playing'); });
        }
    }

    function appendAiReply(chatArea, rawText, displayText) {
        const reply = buildCoachReply(rawText, displayText);
        const bubble = document.createElement('div');
        bubble.className = 'bubble bubble-ai';
        bubble.textContent = reply;
        chatArea.appendChild(bubble);
    }

    function buildCoachReply(raw, display) {
        if (!raw || display === FAIL_TEXT) {
            return "Sorry, I couldn't make out the words. Please try speaking again.";
        }
        const lower = raw.toLowerCase();
        if (/hello|hi|hey/.test(lower)) {
            return "Hello! Great to practice with you. What would you like to talk about today?";
        }
        if (/coffee|food|restaurant|eat|order/.test(lower) || /咖啡|食物|餐厅|吃|点/.test(raw)) {
            return "Ordering food is a great scenario! Try describing what you'd like in a full sentence.";
        }
        if (/weather|today|nice/.test(lower) || /天气|今天|很好/.test(raw)) {
            return "Nice topic! You could say: \"The weather is nice today.\" Want to try expanding on that?";
        }
        return `I heard you say: "${display}". Let's keep going — can you add one more sentence?`;
    }

    async function addTranslation(text) {
        const parts = [];
        let lastIndex = 0;
        const re = new RegExp(CHINESE_RE.source, 'g');
        let match;

        while ((match = re.exec(text)) !== null) {
            if (match.index > lastIndex) {
                parts.push({ type: 'plain', value: text.slice(lastIndex, match.index) });
            }
            parts.push({ type: 'chinese', value: match[0] });
            lastIndex = re.lastIndex;
        }
        if (lastIndex < text.length) {
            parts.push({ type: 'plain', value: text.slice(lastIndex) });
        }

        let result = '';
        for (const part of parts) {
            if (part.type === 'plain') {
                result += part.value;
            } else {
                const en = await translateToEnglish(part.value);
                result += en && en !== part.value
                    ? `${part.value} (${en})`
                    : part.value;
            }
        }
        return result;
    }

    async function translateToEnglish(chineseText) {
        if (translationCache.has(chineseText)) return translationCache.get(chineseText);
        if (LOCAL_DICT[chineseText]) {
            translationCache.set(chineseText, LOCAL_DICT[chineseText]);
            return LOCAL_DICT[chineseText];
        }

        const google = await fetchGoogleTranslate(chineseText);
        if (google) { translationCache.set(chineseText, google); return google; }

        const mymemory = await fetchMyMemory(chineseText);
        if (mymemory) { translationCache.set(chineseText, mymemory); return mymemory; }

        return null;
    }

    async function fetchGoogleTranslate(text) {
        try {
            const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(text)}`;
            const res = await fetch(url);
            if (!res.ok) return null;
            const data = await res.json();
            const translated = data?.[0]?.map((seg) => seg[0]).join('').trim();
            return translated && translated !== text ? translated : null;
        } catch { return null; }
    }

    async function fetchMyMemory(text) {
        try {
            const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=zh-CN|en`;
            const res = await fetch(url);
            if (!res.ok) return null;
            const data = await res.json();
            const translated = data?.responseData?.translatedText?.trim();
            if (translated && !translated.includes('MYMEMORY WARNING') && translated !== text) {
                return translated;
            }
        } catch { /* ignore */ }
        return null;
    }

    function setButtonState(btn, state) {
        btn.classList.remove('recording', 'ended');
        if (state === 'recording') btn.classList.add('recording');
        if (state === 'ended') btn.classList.add('ended');
    }

    function ensureBracketAnimation(btn) {
        if (btn.querySelector('.voice-brackets')) return;
        const brackets = document.createElement('span');
        brackets.className = 'voice-brackets';
        brackets.innerHTML = '<span class="bracket bracket-left"></span><span class="bracket bracket-right"></span>';
        btn.appendChild(brackets);
    }

    function injectStyles() {
        if (document.getElementById('voice-js-styles')) return;
        const style = document.createElement('style');
        style.id = 'voice-js-styles';
        style.textContent = `
            .voice-message-container {
                display: flex;
                flex-direction: column;
                align-items: flex-end;
                gap: 12px;
                margin-top: 16px;
            }
            .bubble-ai { display: block; max-width: 78%; margin-top: 10px; }
            .wx-voice-msg {
                max-width: 72%; opacity: 0;
                transform: translateX(40px);
                transition: opacity 0.3s ease, transform 0.35s ease;
            }
            .wx-voice-msg.slide-in { opacity: 1; transform: translateX(0); }
            .wx-voice-bar {
                display: inline-flex; align-items: center; gap: 8px;
                min-width: 80px; padding: 10px 14px;
                background: #95ec69; border-radius: 6px; cursor: pointer;
                user-select: none; box-shadow: 0 1px 2px rgba(0,0,0,0.06);
            }
            .wx-voice-bar.no-audio { opacity: 0.6; cursor: default; }
            .wx-voice-waves { display: inline-flex; align-items: flex-end; gap: 2px; height: 16px; }
            .wx-voice-waves i { display: block; width: 3px; background: #1a1a1a; border-radius: 1px; height: 6px; }
            .wx-voice-waves i:nth-child(2) { height: 10px; }
            .wx-voice-waves i:nth-child(3) { height: 14px; }
            .wx-voice-bar.playing .wx-voice-waves i { animation: wx-wave 0.8s ease-in-out infinite alternate; }
            .wx-voice-bar.playing .wx-voice-waves i:nth-child(2) { animation-delay: 0.15s; }
            .wx-voice-bar.playing .wx-voice-waves i:nth-child(3) { animation-delay: 0.3s; }
            @keyframes wx-wave { from { height: 4px; } to { height: 16px; } }
            .wx-voice-duration { font-size: 14px; color: #1a1a1a; min-width: 20px; text-align: right; }
            .wx-voice-text {
                margin-top: 6px; padding: 8px 10px; background: #fff;
                border: 1px solid #e5e5e5; border-radius: 6px;
                font-size: 14px; line-height: 1.5; color: #333; word-break: break-word;
            }
            .voice-btn { position: relative; transition: background 0.2s, border-color 0.2s, box-shadow 0.2s; }
            .voice-btn.recording { background: #ffe8e8; border-color: #e74c3c; box-shadow: 0 0 0 4px rgba(231,76,60,0.15); }
            .voice-btn.ended { background: #e8f5e9; border-color: #4caf50; }
            .voice-brackets { position: absolute; inset: -8px; pointer-events: none; opacity: 0; }
            .voice-btn.recording .voice-brackets { opacity: 1; }
            .voice-brackets .bracket {
                position: absolute; top: 50%; width: 14px; height: 28px;
                border: 2px solid #e74c3c; transform: translateY(-50%);
            }
            .voice-brackets .bracket-left {
                left: -4px; border-right: none; border-radius: 12px 0 0 12px;
                animation: bracket-pulse-left 1.2s ease-out infinite;
            }
            .voice-brackets .bracket-right {
                right: -4px; border-left: none; border-radius: 0 12px 12px 0;
                animation: bracket-pulse-right 1.2s ease-out infinite;
            }
            @keyframes bracket-pulse-left {
                0% { transform: translateY(-50%) translateX(0); opacity: 1; }
                100% { transform: translateY(-50%) translateX(-10px); opacity: 0; }
            }
            @keyframes bracket-pulse-right {
                0% { transform: translateY(-50%) translateX(0); opacity: 1; }
                100% { transform: translateY(-50%) translateX(10px); opacity: 0; }
            }
        `;
        document.head.appendChild(style);
    }
})();
