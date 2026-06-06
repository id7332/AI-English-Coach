/**
 * voice.js — 录音控制 + 微信样式语音气泡 + 语音转文字
 * 按钮层：录音启停、UI 三态、扩散动画、播放控制
 * 转文字层：中英混排识别、气泡内文字展示
 */
(function () {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const FAIL_TEXT = '未识别到文字';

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
        let collectedTranscript = '';
        let recognitionFinished = false;
        let audioReady = false;
        let pendingAudio = null;
        let bubbleCreated = false;
        let recognitionTimeout = null;

        recordBtn.addEventListener('click', onRecordClick);

        function onRecordClick() {
            if (isRecording) {
                stopRecording();
            } else {
                startRecording();
            }
        }

        async function startRecording() {
            if (!navigator.mediaDevices?.getUserMedia) {
                alert('当前浏览器不支持录音');
                return;
            }

            try {
                mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            } catch {
                alert('无法访问麦克风，请检查权限');
                return;
            }

            isRecording = true;
            audioChunks = [];
            collectedTranscript = '';
            recognitionFinished = !SpeechRecognition;
            audioReady = false;
            pendingAudio = null;
            bubbleCreated = false;
            clearTimeout(recognitionTimeout);

            setButtonState(recordBtn, 'recording');
            recordBtn.disabled = false;

            mediaRecorder = new MediaRecorder(mediaStream);
            mediaRecorder.ondataavailable = (e) => {
                if (e.data.size > 0) audioChunks.push(e.data);
            };
            mediaRecorder.onstop = onAudioReady;
            mediaRecorder.start();
            recordStartTime = Date.now();

            if (SpeechRecognition) {
                recognition = new SpeechRecognition();
                recognition.lang = 'zh-CN';
                recognition.continuous = true;
                recognition.interimResults = true;

                recognition.onresult = (event) => {
                    let segment = '';
                    for (let i = event.resultIndex; i < event.results.length; i++) {
                        if (event.results[i].isFinal) {
                            segment += event.results[i][0].transcript;
                        }
                    }
                    if (segment) collectedTranscript += segment;
                };

                recognition.onerror = () => {
                    recognitionFinished = true;
                    tryFinishBubble();
                };

                recognition.onend = () => {
                    recognitionFinished = true;
                    tryFinishBubble();
                };

                try {
                    recognition.start();
                } catch {
                    recognitionFinished = true;
                }
            }

            recordBtn.disabled = true;
            requestAnimationFrame(() => { recordBtn.disabled = false; });
        }

        function stopRecording() {
            if (!isRecording) return;
            isRecording = false;
            setButtonState(recordBtn, 'ended');
            setTimeout(() => {
                if (!isRecording) setButtonState(recordBtn, 'default');
            }, 400);

            const durationSec = Math.max(1, Math.round((Date.now() - recordStartTime) / 1000));
            pendingAudio = { durationSec };

            if (mediaRecorder && mediaRecorder.state !== 'inactive') {
                mediaRecorder.stop();
            } else {
                onAudioReady();
            }

            if (recognition) {
                try { recognition.stop(); } catch { /* already stopped */ }
            } else {
                recognitionFinished = true;
            }

            if (mediaStream) {
                mediaStream.getTracks().forEach((t) => t.stop());
                mediaStream = null;
            }

            recognitionTimeout = setTimeout(() => {
                if (!recognitionFinished) {
                    recognitionFinished = true;
                    tryFinishBubble();
                }
            }, 3000);

            tryFinishBubble();
        }

        function onAudioReady() {
            const blob = audioChunks.length
                ? new Blob(audioChunks, { type: 'audio/webm' })
                : null;
            pendingAudio = {
                ...pendingAudio,
                url: blob ? URL.createObjectURL(blob) : null,
                durationSec: pendingAudio?.durationSec ?? 1
            };
            audioReady = true;
            tryFinishBubble();
        }

        function tryFinishBubble() {
            if (bubbleCreated || !audioReady || !recognitionFinished || !pendingAudio) return;

            bubbleCreated = true;
            clearTimeout(recognitionTimeout);

            const text = collectedTranscript.trim() || FAIL_TEXT;
            createVoiceBubble({
                audioUrl: pendingAudio.url,
                durationSec: pendingAudio.durationSec,
                text
            });

            pendingAudio = null;
            audioReady = false;
            recognitionFinished = false;
            collectedTranscript = '';
        }

        function createVoiceBubble({ audioUrl, durationSec, text }) {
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
            textEl.textContent = text;

            wrap.appendChild(bar);
            wrap.appendChild(textEl);
            container.appendChild(wrap);

            requestAnimationFrame(() => wrap.classList.add('slide-in'));

            if (!audioUrl) {
                bar.classList.add('no-audio');
                return;
            }

            const audio = new Audio(audioUrl);
            let playing = false;

            function togglePlay() {
                if (playing) {
                    audio.pause();
                    return;
                }
                document.querySelectorAll('.wx-voice-bar.playing').forEach((el) => {
                    el.classList.remove('playing');
                    el._audio?.pause();
                });
                audio.play();
            }

            bar._audio = audio;

            bar.addEventListener('click', togglePlay);
            bar.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    togglePlay();
                }
            });

            audio.addEventListener('play', () => {
                playing = true;
                bar.classList.add('playing');
            });

            audio.addEventListener('pause', () => {
                playing = false;
                bar.classList.remove('playing');
            });

            audio.addEventListener('ended', () => {
                playing = false;
                bar.classList.remove('playing');
            });

            wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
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

            .wx-voice-msg {
                max-width: 72%;
                opacity: 0;
                transform: translateX(40px);
                transition: opacity 0.3s ease, transform 0.35s ease;
            }

            .wx-voice-msg.slide-in {
                opacity: 1;
                transform: translateX(0);
            }

            .wx-voice-bar {
                display: inline-flex;
                align-items: center;
                gap: 8px;
                min-width: 80px;
                padding: 10px 14px;
                background: #95ec69;
                border-radius: 6px;
                cursor: pointer;
                user-select: none;
                box-shadow: 0 1px 2px rgba(0,0,0,0.06);
            }

            .wx-voice-bar.no-audio { opacity: 0.6; cursor: default; }

            .wx-voice-waves {
                display: inline-flex;
                align-items: flex-end;
                gap: 2px;
                height: 16px;
            }

            .wx-voice-waves i {
                display: block;
                width: 3px;
                background: #1a1a1a;
                border-radius: 1px;
                height: 6px;
            }

            .wx-voice-waves i:nth-child(2) { height: 10px; }
            .wx-voice-waves i:nth-child(3) { height: 14px; }

            .wx-voice-bar.playing .wx-voice-waves i {
                animation: wx-wave 0.8s ease-in-out infinite alternate;
            }

            .wx-voice-bar.playing .wx-voice-waves i:nth-child(2) { animation-delay: 0.15s; }
            .wx-voice-bar.playing .wx-voice-waves i:nth-child(3) { animation-delay: 0.3s; }

            @keyframes wx-wave {
                from { height: 4px; }
                to { height: 16px; }
            }

            .wx-voice-duration {
                font-size: 14px;
                color: #1a1a1a;
                min-width: 20px;
                text-align: right;
            }

            .wx-voice-text {
                margin-top: 6px;
                padding: 8px 10px;
                background: #fff;
                border: 1px solid #e5e5e5;
                border-radius: 6px;
                font-size: 14px;
                line-height: 1.5;
                color: #333;
                word-break: break-word;
            }

            .voice-btn {
                position: relative;
                transition: background 0.2s, border-color 0.2s, box-shadow 0.2s;
            }

            .voice-btn.recording {
                background: #ffe8e8;
                border-color: #e74c3c;
                box-shadow: 0 0 0 4px rgba(231, 76, 60, 0.15);
            }

            .voice-btn.ended {
                background: #e8f5e9;
                border-color: #4caf50;
            }

            .voice-brackets {
                position: absolute;
                inset: -8px;
                pointer-events: none;
                opacity: 0;
            }

            .voice-btn.recording .voice-brackets {
                opacity: 1;
            }

            .voice-brackets .bracket {
                position: absolute;
                top: 50%;
                width: 14px;
                height: 28px;
                border: 2px solid #e74c3c;
                transform: translateY(-50%);
            }

            .voice-brackets .bracket-left {
                left: -4px;
                border-right: none;
                border-radius: 12px 0 0 12px;
                animation: bracket-pulse-left 1.2s ease-out infinite;
            }

            .voice-brackets .bracket-right {
                right: -4px;
                border-left: none;
                border-radius: 0 12px 12px 0;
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
