import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { 
  Camera, Microscope, PenTool, Monitor, Ruler, 
  Plus, Minus, Sun, Share, X, Image as ImageIcon,
  AlertCircle, XCircle, Tablet
} from 'lucide-react';

// ==========================================
// 嚴謹的物理光學引擎 (Math Core Constants)
// ==========================================
const TARGET_PT = 51.95;
const TARGET_MM = 10;
const DEFAULT_PT_TO_MM = TARGET_MM / TARGET_PT; // 約 0.19249 mm/pt
const DEFAULT_K_BASE = TARGET_PT / (TARGET_MM * 1000); // 0.005195 pt/μm
const SCREEN_LINE_PT = 50 / DEFAULT_PT_TO_MM; // 50mm 物理長度對應的邏輯點數 (約 259.75 pt)

export default function App() {
  // --- Refs ---
  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const magVideoRef = useRef(null);
  const streamRef = useRef(null);
  const zoomIntervalRef = useRef(null);
  const pinchRef = useRef({ initialDist: null, initialZoom: 1 });

  // --- States ---
  const [isReady, setIsReady] = useState(false);
  const [showStartup, setShowStartup] = useState(true);
  const [cameraError, setCameraError] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);
  
  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 });
  const [digitalZoom, setDigitalZoom] = useState(1);
  const [brightness, setBrightness] = useState(100);
  const [mode, setMode] = useState('idle'); // 'idle', 'calibrating', 'screen_calibrating', 'measuring'
  const [activePoint, setActivePoint] = useState(null);
  const [focusState, setFocusState] = useState({ x: 0, y: 0, phase: 'hidden', id: 0 });

  // 物理與光學參數
  const [ptToMm, setPtToMm] = useState(DEFAULT_PT_TO_MM);
  const [kBase, setKBase] = useState(DEFAULT_K_BASE);

  // 點位座標
  const [calibPoints, setCalibPoints] = useState({ p1: { x: 0, y: 0 }, p2: { x: 0, y: 0 } });
  const [measurePoints, setMeasurePoints] = useState({ p1: { x: 0, y: 0 }, p2: { x: 0, y: 0 } });
  
  // 面板輸入值
  const [optInputVal, setOptInputVal] = useState('10');
  const [optInputUnit, setOptInputUnit] = useState('mm');
  const [scrInputVal, setScrInputVal] = useState('50');

  // --- 初始化與儲存 ---
  useEffect(() => {
    const savedData = localStorage.getItem('microscope-react-v2');
    if (savedData) {
      try {
        const s = JSON.parse(savedData);
        if (s.kBase) setKBase(s.kBase);
        if (s.ptToMm) setPtToMm(s.ptToMm);
      } catch (e) {
        console.error("載入設定失敗", e);
      }
    }
  }, []);

  const saveSettings = (newKBase, newPtToMm) => {
    localStorage.setItem('microscope-react-v2', JSON.stringify({ kBase: newKBase, ptToMm: newPtToMm }));
  };

  // --- 相機啟動邏輯 (含降級機制) ---
  const startCamera = async () => {
    setCameraError(null);
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 2560 }, height: { ideal: 1440 } }
      });
    } catch (err1) {
      console.warn("高畫質相機失敗，降級重試...", err1);
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      } catch (err2) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true });
        } catch (err3) {
          setCameraError(`[${err3.name}] ${err3.message}`);
          return;
        }
      }
    }

    if (stream) {
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      if (magVideoRef.current) magVideoRef.current.srcObject = stream;
    }
  };

  const handleStartupChoice = (isIPad) => {
    if (isIPad) {
      setPtToMm(DEFAULT_PT_TO_MM);
      setKBase(DEFAULT_K_BASE);
      saveSettings(DEFAULT_K_BASE, DEFAULT_PT_TO_MM);
    } else {
      setMode('screen_calibrating');
    }
    setShowStartup(false);
    setIsReady(true);
    startCamera();
  };

  // --- 視窗 Resize 與預設點位 ---
  const resetPoints = useCallback((w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const offset = Math.min(w, h) * 0.2;
    setCalibPoints({ p1: { x: cx - offset, y: cy }, p2: { x: cx + offset, y: cy } });
    setMeasurePoints({ p1: { x: cx - offset, y: cy }, p2: { x: cx + offset, y: cy } });
  }, []);

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        const w = containerRef.current.offsetWidth;
        const h = containerRef.current.offsetHeight;
        setContainerSize({ w, h });
        // 若點位尚未初始化，則重置點位
        setCalibPoints(prev => {
          if (prev.p1.x === 0 && w > 0) resetPoints(w, h);
          return prev;
        });
      }
    };
    if (isReady) {
      window.addEventListener('resize', updateSize);
      updateSize();
    }
    return () => window.removeEventListener('resize', updateSize);
  }, [isReady, resetPoints]);

  // --- 數學核心換算 ---
  const getRealLengthUm = (pointsDist) => pointsDist ? pointsDist / (kBase * digitalZoom) : 0;
  const getScaleBarPt = (targetUm) => targetUm * (kBase * digitalZoom);
  
  const totalMagnification = useMemo(() => {
    const physicalMmPerUm = (kBase * digitalZoom) * ptToMm;
    return Math.round(physicalMmPerUm / 0.001);
  }, [kBase, digitalZoom, ptToMm]);

  const scaleBarData = useMemo(() => {
    const candidatesUm = [1, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
    let bestUm = 10000;
    let bestPt = getScaleBarPt(bestUm);
    const minW = 45, maxW = window.innerWidth < 768 ? 180 : 250;
    
    for (const um of candidatesUm) {
      const pt = getScaleBarPt(um);
      if (pt >= minW && pt <= maxW) { bestUm = um; bestPt = pt; break; }
    }
    const label = bestUm >= 1000 ? `${bestUm / 1000} mm` : `${bestUm} μm`;
    return { width: bestPt, label };
  }, [kBase, digitalZoom]);

  const measureData = useMemo(() => {
    const distPt = Math.hypot(measurePoints.p1.x - measurePoints.p2.x, measurePoints.p1.y - measurePoints.p2.y);
    const screenDisplayMm = distPt * ptToMm;
    const realUm = getRealLengthUm(distPt);
    const realMm = realUm / 1000;
    const trueMag = (realMm > 0) ? Math.round(screenDisplayMm / realMm) : 0;
    const lengthStr = realUm >= 1000 ? `${realMm.toFixed(3)} mm` : `${realUm.toFixed(1)} μm`;
    const text = `${lengthStr} (${trueMag}x)`;
    const bgWidth = text.length * 9.5 + 20;
    const cx = (measurePoints.p1.x + measurePoints.p2.x) / 2;
    const cy = (measurePoints.p1.y + measurePoints.p2.y) / 2;
    return { text, bgWidth, cx, cy, distPt };
  }, [measurePoints, ptToMm, kBase, digitalZoom]);

  // --- 互動邏輯 ---
  const handleZoom = (delta) => {
    setDigitalZoom(prev => Math.max(1, Math.min(25, prev + delta)));
  };

  const startContinuousZoom = (delta) => {
    handleZoom(delta);
    zoomIntervalRef.current = setInterval(() => {
      setDigitalZoom(prev => Math.max(1, Math.min(25, prev + delta)));
    }, 80);
  };
  const stopContinuousZoom = () => clearInterval(zoomIntervalRef.current);

  const triggerFocus = (e) => {
    // 避免點擊 UI 時觸發對焦
    if (mode !== 'idle' || e.target.closest('.glass-panel') || e.target.closest('.shutter-btn')) return;
    
    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    setFocusState({ x, y, phase: 'animating', id: Date.now() });
    setTimeout(() => {
      setFocusState(prev => ({ ...prev, phase: 'success' }));
      setTimeout(() => setFocusState(prev => ({ ...prev, phase: 'hidden' })), 800);
    }, 500);
  };

  const handlePointerDown = (pointId, e) => {
    e.preventDefault();
    e.stopPropagation();
    setActivePoint(pointId);
  };

  const handleGlobalPointerMove = useCallback((e) => {
    if (!activePoint) return;
    
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    const rect = containerRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(clientX - rect.left, containerSize.w));
    const ny = Math.max(0, Math.min(clientY - rect.top, containerSize.h));

    if (['c1', 'c2'].includes(activePoint)) {
      setCalibPoints(prev => ({
        ...prev, [activePoint === 'c1' ? 'p1' : 'p2']: { x: nx, y: ny }
      }));
    } else if (['m1', 'm2'].includes(activePoint)) {
      setMeasurePoints(prev => ({
        ...prev, [activePoint === 'm1' ? 'p1' : 'p2']: { x: nx, y: ny }
      }));
    }
  }, [activePoint, containerSize]);

  const handleGlobalPointerUp = useCallback(() => {
    if (activePoint) setActivePoint(null);
    stopContinuousZoom();
  }, [activePoint]);

  useEffect(() => {
    window.addEventListener('mousemove', handleGlobalPointerMove);
    window.addEventListener('touchmove', handleGlobalPointerMove, { passive: false });
    window.addEventListener('mouseup', handleGlobalPointerUp);
    window.addEventListener('touchend', handleGlobalPointerUp);
    return () => {
      window.removeEventListener('mousemove', handleGlobalPointerMove);
      window.removeEventListener('touchmove', handleGlobalPointerMove);
      window.removeEventListener('mouseup', handleGlobalPointerUp);
      window.removeEventListener('touchend', handleGlobalPointerUp);
    };
  }, [handleGlobalPointerMove, handleGlobalPointerUp]);

  // 雙指縮放
  const handleTouchStart = (e) => {
    if (e.touches.length === 2 && (mode === 'idle' || mode === 'measuring')) {
      const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      pinchRef.current = { initialDist: dist, initialZoom: digitalZoom };
    }
  };
  const handleTouchMove = (e) => {
    if (e.touches.length === 2 && pinchRef.current.initialDist) {
      const currentDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      setDigitalZoom(Math.max(1, Math.min(25, pinchRef.current.initialZoom * (currentDist / pinchRef.current.initialDist))));
    }
  };
  const handleTouchEnd = (e) => {
    if (e.touches.length < 2) pinchRef.current.initialDist = null;
  };

  // --- 面板儲存邏輯 ---
  const saveOptCalibration = () => {
    const val = parseFloat(optInputVal);
    if (isNaN(val) || val <= 0) return alert("請輸入有效數值");
    const targetUm = optInputUnit === 'um' ? val : val * 1000;
    const distPt = Math.hypot(calibPoints.p1.x - calibPoints.p2.x, calibPoints.p1.y - calibPoints.p2.y);
    const newKBase = (distPt / digitalZoom) / targetUm;
    setKBase(newKBase);
    saveSettings(newKBase, ptToMm);
    setMode('idle');
  };

  const saveScrCalibration = () => {
    const valMm = parseFloat(scrInputVal);
    if (isNaN(valMm) || valMm <= 0) return alert("請輸入有效數值");
    const newPtToMm = valMm / SCREEN_LINE_PT;
    setPtToMm(newPtToMm);
    saveSettings(kBase, newPtToMm);
    setMode('idle');
  };

  const changeMode = (newMode) => {
    if (newMode === 'calibrating' || newMode === 'measuring') {
       const pts = newMode === 'calibrating' ? calibPoints : measurePoints;
       if (pts.p1.x === 0 || Math.hypot(pts.p1.x - pts.p2.x, pts.p1.y - pts.p2.y) < 10) {
         resetPoints(containerSize.w, containerSize.h);
       }
    }
    setMode(newMode);
  };

  // --- 截圖引擎 ---
  const takeSnapshot = async () => {
    if (!videoRef.current || !videoRef.current.videoWidth) return;
    
    // 閃光回饋
    setFocusState({ x: 0, y: 0, phase: 'flash', id: Date.now() });
    setTimeout(() => setFocusState(prev => ({...prev, phase: 'hidden'})), 150);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dpr = window.devicePixelRatio || 2;
    const canvas = document.createElement('canvas');
    canvas.width = vw * dpr;
    canvas.height = vh * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const video = videoRef.current;
    const vRatio = video.videoWidth / video.videoHeight;
    const sRatio = vw / vh;
    let sw = video.videoWidth, sh = video.videoHeight, sx = 0, sy = 0;
    if (sRatio > vRatio) { sh = sw / sRatio; sy = (video.videoHeight - sh) / 2; }
    else { sw = sh * sRatio; sx = (video.videoWidth - sw) / 2; }

    const zsw = sw / digitalZoom, zsh = sh / digitalZoom;
    const zsx = sx + (sw - zsw) / 2, zsy = sy + (sh - zsh) / 2;

    ctx.filter = `brightness(${brightness}%)`;
    ctx.drawImage(video, zsx, zsy, zsw, zsh, 0, 0, vw, vh);
    ctx.filter = 'none';

    const isMobile = vw < 768;
    const sbMarginX = isMobile ? 16 : 32, sbMarginY = isMobile ? 24 : 32;
    
    // 繪製比例尺
    const sbX = vw - sbMarginX - scaleBarData.width, sbY = sbMarginY + 40;
    ctx.fillStyle = 'rgba(17, 24, 39, 0.75)'; 
    ctx.beginPath(); ctx.roundRect(sbX - 20, sbY - 40, scaleBarData.width + 40, 60, 12); ctx.fill();
    ctx.fillStyle = 'white'; ctx.font = 'bold 16px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; 
    ctx.fillText(scaleBarData.label, sbX + scaleBarData.width / 2, sbY - 8);
    ctx.strokeStyle = 'white'; ctx.lineWidth = isMobile ? 2 : 4; 
    ctx.beginPath(); ctx.moveTo(sbX, sbY - 8); ctx.lineTo(sbX, sbY); ctx.lineTo(sbX + scaleBarData.width, sbY); ctx.lineTo(sbX + scaleBarData.width, sbY - 8); ctx.stroke();

    // 繪製滑桿狀態
    const panelW = isMobile ? 56 : 64, panelH = isMobile ? 280 : 360, panelX = vw - panelW - sbMarginX, panelY = vh / 2 - panelH / 2 - 20;
    ctx.fillStyle = 'rgba(17, 24, 39, 0.75)'; 
    ctx.beginPath(); ctx.roundRect(panelX, panelY, panelW, panelH, panelW / 2); ctx.fill();
    const trackX = panelX + panelW / 2, trackTop = panelY + 60, trackBottom = panelY + panelH - 80;
    ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(trackX, trackTop); ctx.lineTo(trackX, trackBottom); ctx.stroke();
    ctx.fillStyle = '#d1d5db'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('+', trackX, trackTop - 30); ctx.fillText('-', trackX, trackBottom + 30);
    
    // Thumb
    const minZoom = 1;
    const maxZoom = 25;
    const zRatio = (digitalZoom - minZoom) / (maxZoom - minZoom); const thumbY = trackBottom - zRatio * (trackBottom - trackTop);
    ctx.beginPath(); ctx.arc(trackX, thumbY, 18, 0, 2 * Math.PI); ctx.fillStyle = 'white'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = '#3b82f6'; ctx.stroke();
    
    ctx.fillStyle = 'white'; ctx.font = 'bold 10px sans-serif'; ctx.fillText('真實倍率', trackX, panelY + panelH - 30);
    ctx.fillStyle = '#60a5fa'; ctx.font = 'bold 18px monospace'; ctx.fillText(`${totalMagnification}x`, trackX, panelY + panelH - 15);

    // 繪製線段與數據
    if (mode === 'measuring' || mode === 'calibrating') {
      const pts = mode === 'measuring' ? measurePoints : calibPoints;
      const color = mode === 'measuring' ? '#3b82f6' : '#22c55e';
      ctx.beginPath(); ctx.moveTo(pts.p1.x, pts.p1.y); ctx.lineTo(pts.p2.x, pts.p2.y); ctx.strokeStyle = color; ctx.lineWidth = mode==='measuring'?4:3; 
      if (mode === 'calibrating') ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
      
      [pts.p1, pts.p2].forEach(p => {
        ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, Math.PI * 2); ctx.fillStyle = color; ctx.globalAlpha = 0.8; ctx.fill(); 
        ctx.globalAlpha = 1.0; ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fillStyle = 'white'; ctx.fill();
      });

      if (mode === 'measuring') {
        const { text, bgWidth, cx, cy } = measureData;
        ctx.fillStyle = 'rgba(17, 24, 39, 0.85)'; ctx.strokeStyle = color; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.roundRect(cx - bgWidth/2, cy - 58, bgWidth, 36, 8); ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'white'; ctx.font = 'bold 16px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; 
        ctx.fillText(text, cx, cy - 40);
      }
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
    setPreviewImage(dataUrl);
  };

  const handleShare = async () => {
    try {
      const blob = await (await fetch(previewImage)).blob();
      const file = new File([blob], `Microscope_${Date.now()}.jpg`, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: '顯微影像' });
      } else {
        const link = document.createElement('a'); link.href = previewImage;
        link.download = `Microscope_${Date.now()}.jpg`; link.click();
      }
    } catch (e) {}
  };

  // --- Render Helpers ---
  const getActivePtCoords = () => {
    if (!activePoint) return { x: 0, y: 0 }; // 防止 null 崩潰
    if (['c1', 'c2'].includes(activePoint)) return calibPoints[activePoint === 'c1' ? 'p1' : 'p2'];
    return measurePoints[activePoint === 'm1' ? 'p1' : 'p2'];
  };
  const activePtCoords = getActivePtCoords();
  
  const isMobile = window.innerWidth < 768; 
  const loupeRadius = isMobile ? 70 : 90; 
  const loupeScale = isMobile ? 2.5 : 3;

  return (
    <>
      {/* 注入自訂動畫與樣式 */}
      <style>{`
        input[type=range] { -webkit-appearance: none; background: transparent; outline: none; }
        input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; height: 28px; width: 28px; border-radius: 50%; background: #fff; border: 3px solid #f59e0b; cursor: pointer; margin-top: -12px; }
        input[type=range]::-webkit-slider-runnable-track { width: 100%; height: 4px; background: rgba(255,255,255,0.3); border-radius: 2px; }
        .shutter-btn:active .shutter-inner { transform: scale(0.85); background-color: #d1d5db; }
        .btn-active:active { transform: scale(0.9); opacity: 0.8; }
        .glass-panel { background: rgba(17, 24, 39, 0.85); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); border: 1px solid rgba(255, 255, 255, 0.2); box-shadow: 0 10px 25px rgba(0, 0, 0, 0.5); }
        .focus-ring { position: absolute; width: 80px; height: 80px; border-radius: 12px; transform: translate(-50%, -50%); pointer-events: none; z-index: 10; opacity: 0; }
        @keyframes focusPulse { 0% { transform: scale(1.5); opacity: 0; border-color: rgba(255,255,255,0.8); border-width: 2px;} 50% { transform: scale(0.8); opacity: 1; border-color: #eab308; border-width: 3px;} 100% { transform: scale(1); opacity: 0.8; border-color: #eab308; border-width: 2px;} }
        @keyframes focusSuccess { 0% { border-color: #eab308; opacity: 0.8; } 50% { border-color: #22c55e; opacity: 1; transform: scale(1.05);} 100% { border-color: #22c55e; opacity: 0; transform: scale(1);} }
        .focus-ring.animating { animation: focusPulse 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        .focus-ring.success { animation: focusSuccess 0.8s ease-out forwards; }
      `}</style>

      {/* --- 啟動 Modal --- */}
      {showStartup && (
        <div className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-md flex items-center justify-center p-6">
          <div className="glass-panel p-8 rounded-3xl max-w-md w-full text-center border-2 border-white/20 shadow-2xl">
            <div className="flex justify-center mb-6">
              <div className="bg-blue-500/20 p-4 rounded-full"><Tablet className="w-12 h-12 text-blue-400" /></div>
            </div>
            <h1 className="text-2xl font-bold text-white mb-4">設備類型確認</h1>
            <p className="text-gray-300 mb-8 leading-relaxed text-base">
              請問您目前是否正在使用 <span className="text-blue-400 font-bold">iPad (264 PPI)</span>？<br/>
              <span className="text-xs text-gray-500 mt-2 block text-green-400">點擊「是」將自動套用專屬精準參數：<br/>10 mm = 51.95 pt</span>
            </p>
            <div className="flex gap-4">
              <button onClick={() => handleStartupChoice(false)} className="flex-1 py-4 bg-gray-700 hover:bg-gray-600 rounded-xl font-bold text-lg btn-active transition-all text-white">否</button>
              <button onClick={() => handleStartupChoice(true)} className="flex-1 py-4 bg-blue-600 hover:bg-blue-500 rounded-xl font-bold text-lg shadow-xl btn-active transition-all text-white">是</button>
            </div>
          </div>
        </div>
      )}

      {/* --- 預覽 Modal --- */}
      {previewImage && (
        <div className="fixed inset-0 z-[110] bg-black/95 backdrop-blur-lg flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-2xl flex justify-between items-center mb-4">
            <div className="flex items-center gap-2 text-white font-bold text-lg"><ImageIcon/><span>影像擷取成功</span></div>
            <button onClick={() => setPreviewImage(null)} className="text-white bg-gray-800 p-2 rounded-full active:scale-90"><X/></button>
          </div>
          <img src={previewImage} alt="Preview" className="w-full max-h-[60vh] object-contain rounded-xl border border-white/20 shadow-2xl mb-6" />
          <div className="w-full max-w-sm flex flex-col gap-3">
            <button onClick={handleShare} className="w-full bg-blue-600 py-4 rounded-xl font-bold text-lg flex justify-center items-center gap-2 text-white shadow-xl btn-active">
              <Share/> 儲存至相簿 / 分享
            </button>
          </div>
        </div>
      )}

      {/* --- 主畫面 --- */}
      <div className="flex flex-col h-screen w-full relative bg-black overflow-hidden select-none touch-none">
        
        {/* 相機容器 */}
        <div 
          ref={containerRef}
          className="absolute inset-0 overflow-hidden flex items-center justify-center"
          onClick={triggerFocus}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <div className="w-full h-full origin-center flex items-center justify-center transition-transform duration-75 z-0">
            <video 
              ref={videoRef} autoPlay playsInline muted disablePictureInPicture 
              className="w-full h-full object-cover pointer-events-none"
              style={{ transform: `scale(${digitalZoom})`, filter: `brightness(${brightness}%)` }}
            />
          </div>
          
          {/* 閃光與對焦 */}
          <div className={`absolute inset-0 bg-white z-50 pointer-events-none transition-opacity duration-200 ${focusState.phase === 'flash' ? 'opacity-100' : 'opacity-0'}`}></div>
          <div className={`focus-ring ${focusState.phase === 'animating' ? 'animating' : focusState.phase === 'success' ? 'success' : 'hidden'}`} style={{left: focusState.x, top: focusState.y}}></div>

          {/* 相機錯誤 */}
          {cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/95 z-50 px-6 text-center">
               <AlertCircle className="w-16 h-16 text-red-500 mb-2"/>
               <h2 className="text-2xl font-bold text-white">無法存取相機</h2>
               <p className="text-red-400 text-sm font-mono bg-red-900/30 p-4 rounded-lg max-w-md border border-red-500/50 my-4">{cameraError}</p>
               <button onClick={startCamera} className="px-8 py-3 bg-blue-600 hover:bg-blue-500 rounded-full font-bold text-white shadow-xl btn-active flex items-center gap-2"><Monitor/> 重新嘗試</button>
            </div>
          )}

          {/* SVG 互動疊加層 */}
          <svg className={`absolute inset-0 w-full h-full z-20 pointer-events-none ${mode === 'idle' ? 'hidden' : ''}`}>
            
            {/* 設備校正層 (橘) */}
            {mode === 'screen_calibrating' && (
              <g>
                <line x1={containerSize.w/2 - SCREEN_LINE_PT/2} y1={containerSize.h - 450} x2={containerSize.w/2 + SCREEN_LINE_PT/2} y2={containerSize.h - 450} stroke="#f59e0b" strokeWidth="5" strokeLinecap="round" />
                <line x1={containerSize.w/2 - SCREEN_LINE_PT/2} y1={containerSize.h - 475} x2={containerSize.w/2 - SCREEN_LINE_PT/2} y2={containerSize.h - 425} stroke="#f59e0b" strokeWidth="5" strokeLinecap="round" />
                <line x1={containerSize.w/2 + SCREEN_LINE_PT/2} y1={containerSize.h - 475} x2={containerSize.w/2 + SCREEN_LINE_PT/2} y2={containerSize.h - 425} stroke="#f59e0b" strokeWidth="5" strokeLinecap="round" />
              </g>
            )}

            {/* 比例校正層 (綠) */}
            {mode === 'calibrating' && (
              <g>
                <line x1={calibPoints.p1.x} y1={calibPoints.p1.y} x2={calibPoints.p2.x} y2={calibPoints.p2.y} stroke="#22c55e" strokeWidth="3" strokeDasharray="6 4" />
                <g transform={`translate(${calibPoints.p1.x}, ${calibPoints.p1.y})`} className="pointer-events-auto cursor-pointer" onPointerDown={(e) => handlePointerDown('c1', e)}><circle r="48" fill="transparent" /><circle r="12" fill="#22c55e" className="opacity-80" /><circle r="4" fill="white" /></g>
                <g transform={`translate(${calibPoints.p2.x}, ${calibPoints.p2.y})`} className="pointer-events-auto cursor-pointer" onPointerDown={(e) => handlePointerDown('c2', e)}><circle r="48" fill="transparent" /><circle r="12" fill="#22c55e" className="opacity-80" /><circle r="4" fill="white" /></g>
              </g>
            )}

            {/* 測量層 (藍) */}
            {mode === 'measuring' && (
              <g>
                <line x1={measurePoints.p1.x} y1={measurePoints.p1.y} x2={measurePoints.p2.x} y2={measurePoints.p2.y} stroke="#3b82f6" strokeWidth="3" />
                <g transform={`translate(${measurePoints.p1.x}, ${measurePoints.p1.y})`} className="pointer-events-auto cursor-pointer" onPointerDown={(e) => handlePointerDown('m1', e)}><circle r="48" fill="transparent" /><circle r="12" fill="#3b82f6" className="opacity-90" /><circle r="4" fill="white" /></g>
                <g transform={`translate(${measurePoints.p2.x}, ${measurePoints.p2.y})`} className="pointer-events-auto cursor-pointer" onPointerDown={(e) => handlePointerDown('m2', e)}><circle r="48" fill="transparent" /><circle r="12" fill="#3b82f6" className="opacity-90" /><circle r="4" fill="white" /></g>
                <g transform={`translate(${measureData.cx}, ${measureData.cy - 40})`}>
                  <rect x={-measureData.bgWidth/2} y="-18" width={measureData.bgWidth} height="36" rx="8" fill="rgba(17, 24, 39, 0.85)" stroke="#3b82f6" strokeWidth="1.5"/>
                  <text x="0" y="0" fill="white" fontSize="16" fontFamily="monospace" fontWeight="bold" textAnchor="middle" dominantBaseline="central">{measureData.text}</text>
                </g>
              </g>
            )}
          </svg>
        </div>

        {/* 🚀 重構的放大鏡 (常駐 DOM，透過 CSS hidden 切換) 🚀 */}
        <div 
          className={`absolute top-6 left-6 md:top-8 md:left-8 rounded-full bg-gray-900 z-50 overflow-hidden pointer-events-none border-2 border-white/20 shadow-2xl ${activePoint ? 'block' : 'hidden'}`} 
          style={{width: loupeRadius*2, height: loupeRadius*2}}
        >
          <div className="absolute top-1/2 left-1/2 w-0 h-0 flex items-center justify-center" style={{transform: `scale(${loupeScale})`}}>
            <div className="absolute top-0 left-0" style={{transform: `translate(${-activePtCoords.x}px, ${-activePtCoords.y}px)`}}>
              <div className="origin-center absolute top-0 left-0" style={{width: containerSize.w, height: containerSize.h, transform: `scale(${digitalZoom})`}}>
                <video ref={magVideoRef} autoPlay playsInline muted disablePictureInPicture className="w-full h-full object-cover pointer-events-none" style={{ filter: `brightness(${brightness}%)` }} />
              </div>
            </div>
          </div>
          <div className="absolute inset-0 flex items-center justify-center opacity-90 pointer-events-none">
            <div className="w-10 h-[2px] bg-green-400 absolute"></div>
            <div className="w-[2px] h-10 bg-green-400 absolute"></div>
          </div>
        </div>

        {/* --- UI 控制層 --- */}
        <div className="absolute inset-0 z-30 pointer-events-none flex flex-col justify-between transition-opacity duration-300" style={{ opacity: mode === 'screen_calibrating' ? 1 : 1 }}>
          
          {/* Top */}
          <div className={`w-full p-4 md:p-8 flex justify-end items-start transition-opacity ${mode==='screen_calibrating' ? 'opacity-0' : 'opacity-100'}`}>
            <div className="glass-panel p-3 md:p-4 rounded-xl md:rounded-2xl flex flex-col items-end gap-2 pointer-events-none shadow-xl">
              <div className="flex items-center gap-2 text-gray-300">
                <span className="font-bold text-sm md:text-base tracking-wide text-white">標本比例尺</span>
                <Ruler className="w-4 h-4 md:w-5 md:h-5"/>
              </div>
              <div className="border-b-2 md:border-b-4 border-l-2 md:border-l-4 border-r-2 md:border-r-4 border-white h-2 md:h-3 relative transition-all duration-300 mt-2" style={{width: scaleBarData.width}}>
                <div className="whitespace-nowrap absolute -top-5 md:-top-7 left-1/2 -translate-x-1/2 text-sm md:text-lg font-mono font-bold text-white drop-shadow-md">{scaleBarData.label}</div>
              </div>
            </div>
          </div>

          {/* Mid */}
          <div className={`flex-1 flex justify-between items-center px-4 md:px-12 transition-opacity ${mode==='screen_calibrating' ? 'opacity-0' : 'opacity-100'}`}>
            <div className="flex flex-col gap-6 pointer-events-auto">
              <button onClick={() => changeMode('calibrating')} className="glass-panel w-20 h-20 md:w-24 md:h-24 rounded-3xl flex flex-col items-center justify-center gap-1 btn-active shadow-lg">
                <Microscope className="w-8 h-8 text-green-400"/><span className="text-xs font-bold text-white">比例校正</span>
              </button>
              <button onClick={() => changeMode('measuring')} className="glass-panel w-20 h-20 md:w-24 md:h-24 rounded-3xl flex flex-col items-center justify-center gap-1 btn-active shadow-lg">
                <PenTool className="w-8 h-8 text-blue-400"/><span className="text-xs font-bold text-white">測量長度</span>
              </button>
            </div>

            <div className="flex flex-col items-center gap-8 pointer-events-auto">
              <button onPointerDown={()=>startContinuousZoom(0.1)} onPointerUp={stopContinuousZoom} onPointerLeave={stopContinuousZoom} className="glass-panel w-20 h-20 md:w-28 md:h-28 rounded-full flex items-center justify-center btn-active shadow-2xl">
                <Plus className="w-12 h-12 text-white"/>
              </button>
              <div className="flex flex-col items-center glass-panel px-4 py-2 rounded-2xl shadow-lg border border-white/10">
                <span className="text-[10px] text-gray-400 font-bold tracking-widest uppercase">數位放大</span>
                <div className="font-mono font-bold text-2xl md:text-4xl text-blue-400">{digitalZoom.toFixed(1)}x</div>
              </div>
              <button onPointerDown={()=>startContinuousZoom(-0.1)} onPointerUp={stopContinuousZoom} onPointerLeave={stopContinuousZoom} className="glass-panel w-20 h-20 md:w-28 md:h-28 rounded-full flex items-center justify-center btn-active shadow-2xl">
                <Minus className="w-12 h-12 text-white"/>
              </button>
            </div>
          </div>

          {/* Bottom */}
          <div className={`w-full p-6 md:p-10 flex flex-col items-center gap-6 transition-opacity ${mode==='screen_calibrating' ? 'opacity-0' : 'opacity-100'}`}>
            <div className="pointer-events-auto flex items-center gap-4 glass-panel px-8 py-3 rounded-full shadow-2xl border border-white/10">
              <Sun className="w-6 h-6 text-orange-400"/>
              <input type="range" className="w-32 md:w-56" min="50" max="200" step="1" value={brightness} onChange={(e)=>setBrightness(e.target.value)} />
              <span className="font-mono font-bold text-orange-400 w-12 text-center text-lg">{brightness}%</span>
            </div>

            <div className="pointer-events-auto">
              <button onClick={takeSnapshot} className="shutter-btn w-20 h-20 md:w-28 md:h-28 rounded-full border-[6px] border-white p-2 bg-transparent shadow-[0_0_30px_rgba(0,0,0,0.8)] btn-active">
                <div className="shutter-inner w-full h-full bg-white rounded-full flex items-center justify-center shadow-inner">
                  <Camera className="w-10 h-10 md:w-14 md:h-14 text-gray-900"/>
                </div>
              </button>
            </div>
          </div>

          {/* Hidden Panels (Absolute Pos) */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-50">
            {mode === 'screen_calibrating' && (
              <div className="absolute bottom-12 w-[90%] max-w-md pointer-events-auto">
                <div className="glass-panel p-6 rounded-3xl border-orange-500 border-2 shadow-2xl">
                  <div className="flex items-center gap-3 mb-3"><Monitor className="text-orange-400"/><h3 className="text-lg font-bold text-white">設備校正模式</h3></div>
                  <p className="text-sm text-orange-100 mb-5 leading-relaxed pl-1">請用實體直尺測量上方橘色線段長度：<br/><span className="text-xs text-orange-400">預設值為 iPad 標準數據 (50.0 mm)</span></p>
                  <div className="flex gap-2 mb-6">
                    <input type="number" value={scrInputVal} onChange={(e)=>setScrInputVal(e.target.value)} className="flex-1 bg-black/60 border border-gray-600 rounded-xl p-4 text-white text-3xl text-center outline-none focus:border-orange-500" />
                    <div className="bg-black/60 border border-gray-600 rounded-xl px-5 flex items-center justify-center text-white text-xl font-bold">mm</div>
                  </div>
                  <div className="flex gap-4">
                    <button onClick={()=>changeMode('idle')} className="flex-1 py-4 bg-gray-700 rounded-xl font-bold text-white btn-active">取消</button>
                    <button onClick={saveScrCalibration} className="flex-1 py-4 bg-orange-600 rounded-xl font-bold text-white shadow-lg btn-active">確認校正</button>
                  </div>
                </div>
              </div>
            )}

            {mode === 'calibrating' && (
              <div className="absolute bottom-12 w-[90%] max-w-md pointer-events-auto">
                <div className="glass-panel p-8 rounded-3xl border-green-500/30 border-2 shadow-2xl">
                  <div className="flex items-center gap-3 mb-4"><Ruler className="text-green-400"/><h3 className="text-xl font-bold text-white">標本比例校正</h3></div>
                  <div className="flex gap-2 mb-6">
                    <input type="number" value={optInputVal} onChange={(e)=>setOptInputVal(e.target.value)} className="flex-1 bg-black/60 border border-gray-600 rounded-xl p-4 text-white text-3xl text-center outline-none focus:border-green-500" step="0.1" />
                    <select value={optInputUnit} onChange={(e)=>setOptInputUnit(e.target.value)} className="bg-black/60 border border-gray-600 rounded-xl px-4 text-white text-lg"><option value="mm">mm</option><option value="um">μm</option></select>
                  </div>
                  <div className="flex gap-4">
                    <button onClick={()=>changeMode('idle')} className="flex-1 py-4 bg-gray-700 rounded-xl font-bold text-white btn-active">取消</button>
                    <button onClick={saveOptCalibration} className="flex-1 py-4 bg-green-600 rounded-xl font-bold text-white btn-active">儲存校正</button>
                  </div>
                </div>
              </div>
            )}
            
            {mode === 'measuring' && (
              <div className="absolute bottom-40 pointer-events-auto">
                <button onClick={()=>changeMode('idle')} className="glass-panel px-10 py-5 rounded-full border-blue-500/50 border-2 flex items-center gap-3 btn-active shadow-2xl">
                  <XCircle className="w-6 h-6 text-red-400"/><span className="text-white font-bold text-lg">結束測量模式</span>
                </button>
              </div>
            )}
          </div>
        </div>

      </div>
    </>
  );
}
