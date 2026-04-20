/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { 
  Camera, Microscope, Ruler, Plus, Minus, X, 
  XCircle, Tablet, Settings, Crosshair, 
  Activity, Zap, Info, Download, Trash2,
  ChevronRight, Beaker
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// ==========================================
// 物理光學引擎常數 (Physics Core Constants)
// ==========================================
const TARGET_PT = 51.95;
const TARGET_MM = 10;
const DEFAULT_PT_TO_MM = TARGET_MM / TARGET_PT; 
const DEFAULT_K_BASE = TARGET_PT / (TARGET_MM * 1000); 
const MIN_ZOOM = 1;
const MAX_ZOOM = 15;

export default function App() {
  // --- Refs ---
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zoomIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // --- States ---
  const [isReady, setIsReady] = useState(false);
  const [showStartup, setShowStartup] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  
  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 });
  const [digitalZoom, setDigitalZoom] = useState(1);
  const [brightness, setBrightness] = useState(100);
  const [mode, setMode] = useState<'idle' | 'measuring'>('idle');
  const [activePoint, setActivePoint] = useState<string | null>(null);
  const [focusState, setFocusState] = useState<{ x: number, y: number, phase: 'hidden' | 'animating' | 'success' | 'flash', id: number }>({ 
    x: 0, y: 0, phase: 'hidden', id: 0 
  });

  // 物理與光學參數
  const [ptToMm, setPtToMm] = useState(DEFAULT_PT_TO_MM);
  const [kBase, setKBase] = useState(DEFAULT_K_BASE);

  // 點位座標
  const [measurePoints, setMeasurePoints] = useState({ p1: { x: 0, y: 0 }, p2: { x: 0, y: 0 } });
  
  // --- 初始化與儲存 ---
  useEffect(() => {
    const savedData = localStorage.getItem('microscope-metrology-artistic-v1');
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

  const saveSettings = (newKBase: number, newPtToMm: number) => {
    localStorage.setItem('microscope-metrology-artistic-v1', JSON.stringify({ kBase: newKBase, ptToMm: newPtToMm }));
  };

  const startCamera = async () => {
    setCameraError(null);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 2160 } }
      });
    } catch (err1) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      } catch (err2) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true });
        } catch (err3) {
          setCameraError("Camera access denied. Please verify permissions.");
          return;
        }
      }
    }
    if (stream) {
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
    }
  };

  const handleStartupChoice = (deviceType: 'ipad' | 'custom') => {
    if (deviceType === 'ipad') {
      setPtToMm(DEFAULT_PT_TO_MM);
      setKBase(DEFAULT_K_BASE);
      saveSettings(DEFAULT_K_BASE, DEFAULT_PT_TO_MM);
    }
    setShowStartup(false);
    setIsReady(true);
    startCamera();
  };

  const resetPoints = useCallback((w: number, h: number) => {
    const cx = w / 2, cy = h / 2, offset = Math.min(w, h) * 0.2;
    setMeasurePoints({ p1: { x: cx - offset, y: cy }, p2: { x: cx + offset, y: cy } });
  }, []);

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        const w = containerRef.current.offsetWidth, h = containerRef.current.offsetHeight;
        setContainerSize({ w, h });
        if (measurePoints.p1.x === 0 && w > 0) resetPoints(w, h);
      }
    };
    if (isReady) {
      window.addEventListener('resize', updateSize);
      updateSize();
    }
    return () => window.removeEventListener('resize', updateSize);
  }, [isReady, resetPoints, measurePoints.p1.x]);

  const getScaleBarPt = (targetUm: number) => targetUm * (kBase * digitalZoom);
  
  const scaleBarData = useMemo(() => {
    const candidatesUm = [1, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    let bestUm = 100;
    for (const um of candidatesUm) {
      const pt = getScaleBarPt(um);
      if (pt >= 40 && pt <= 150) { bestUm = um; break; }
    }
    return { width: getScaleBarPt(bestUm), label: bestUm >= 1000 ? `${bestUm / 1000}mm` : `${bestUm}µm` };
  }, [kBase, digitalZoom]);

  const measureData = useMemo(() => {
    const distPt = Math.hypot(measurePoints.p1.x - measurePoints.p2.x, measurePoints.p1.y - measurePoints.p2.y);
    const realUm = distPt / (kBase * digitalZoom);
    const label = realUm >= 1000 ? `${(realUm / 1000).toFixed(3)}mm` : `${Math.round(realUm)}µm`;
    return { label, distPt };
  }, [measurePoints, kBase, digitalZoom]);

  const handleZoom = (delta: number) => setDigitalZoom(prev => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev + delta)));
  const startContinuousZoom = (delta: number) => {
    handleZoom(delta);
    zoomIntervalRef.current = setInterval(() => handleZoom(delta), 80);
  };
  const stopContinuousZoom = () => zoomIntervalRef.current && clearInterval(zoomIntervalRef.current);

  const triggerFocus = (e: React.MouseEvent) => {
    if (mode !== 'idle' || (e.target as HTMLElement).closest('.ignore-focus')) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setFocusState({ x: e.clientX - rect.left, y: e.clientY - rect.top, phase: 'animating', id: Date.now() });
    setTimeout(() => {
      setFocusState(prev => ({ ...prev, phase: 'success' }));
      setTimeout(() => setFocusState(prev => ({ ...prev, phase: 'hidden' })), 800);
    }, 500);
  };

  const handlePointerDown = (pointId: string, e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    setActivePoint(pointId);
  };

  const handleGlobalPointerMove = useCallback((e: PointerEvent) => {
    if (!activePoint || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(e.clientX - rect.left, containerSize.w));
    const ny = Math.max(0, Math.min(e.clientY - rect.top, containerSize.h));
    setMeasurePoints(prev => ({ ...prev, [activePoint === 'm1' ? 'p1' : 'p2']: { x: nx, y: ny } }));
  }, [activePoint, containerSize]);

  useEffect(() => {
    const up = () => { setActivePoint(null); stopContinuousZoom(); };
    window.addEventListener('pointermove', handleGlobalPointerMove);
    window.addEventListener('pointerup', up);
    return () => { window.removeEventListener('pointermove', handleGlobalPointerMove); window.removeEventListener('pointerup', up); };
  }, [handleGlobalPointerMove]);

  const takeSnapshot = async () => {
    if (!videoRef.current || !videoRef.current.videoWidth) return;
    setFocusState(prev => ({ ...prev, phase: 'flash', id: Date.now() }));
    setTimeout(() => setFocusState(prev => ({...prev, phase: 'hidden'})), 150);

    const rect = containerRef.current!.getBoundingClientRect();
    const vw = rect.width, vh = rect.height;
    const dpr = window.devicePixelRatio || 2;
    const canvas = document.createElement('canvas');
    canvas.width = vw * dpr; canvas.height = vh * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const video = videoRef.current;
    const vRatio = video.videoWidth / video.videoHeight, sRatio = vw / vh;
    let sw = video.videoWidth, sh = video.videoHeight, sx = 0, sy = 0;
    if (sRatio > vRatio) { sh = sw / sRatio; sy = (video.videoHeight - sh) / 2; }
    else { sw = sh * sRatio; sx = (video.videoWidth - sw) / 2; }

    const zsw = sw / digitalZoom, zsh = sh / digitalZoom;
    const zsx = sx + (sw - zsw) / 2, zsy = sy + (sh - zsh) / 2;

    ctx.filter = `brightness(${brightness}%)`;
    ctx.drawImage(video, zsx, zsy, zsw, zsh, 0, 0, vw, vh);
    ctx.filter = 'none';

    if (mode === 'measuring') {
      ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(measurePoints.p1.x, measurePoints.p1.y); ctx.lineTo(measurePoints.p2.x, measurePoints.p2.y); ctx.stroke();
    }
    // Simple watermark/scale
    ctx.fillStyle = 'white'; ctx.font = 'bold 12px Mono'; ctx.fillText(scaleBarData.label, 30, vh - 30);
    setPreviewImage(canvas.toDataURL('image/jpeg', 0.95));
  };

  return (
    <div className="fixed inset-0 bg-[#0F1115] text-[#E5E7EB] font-sans overflow-hidden select-none">
      <div className="vignette-overlay" />
      
      <div className="absolute inset-0 flex">
        {/* Left Vertical Brand & Mag Section */}
        <div className="w-48 border-r border-white/10 flex flex-col justify-between p-8 z-10">
          <div className="vertical-label">
            MicroScale / Advanced Optics / Build 10.4.2
          </div>
          <div className="flex flex-col gap-1">
            <motion.div 
              key={Math.round(digitalZoom)}
              initial={{ y: 10, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              className="text-7xl font-black leading-none tracking-tighter"
            >
              {Math.floor(digitalZoom)}
            </motion.div>
            <div className="text-3xl font-light opacity-50">
              .{(digitalZoom % 1).toFixed(2).split('.')[1]}x
            </div>
            <div className="mt-4 text-[10px] uppercase tracking-widest text-[#3B82F6] font-bold">
              Digital Zoom Active
            </div>
          </div>
        </div>

        {/* Main Viewport Area */}
        <div className="flex-1 relative bg-black flex items-center justify-center p-12">
          {/* Lens Viewport */}
          <div 
            ref={containerRef}
            className="lens-mask w-full max-w-[700px] aspect-square flex items-center justify-center bg-zinc-900 group"
            onClick={triggerFocus}
          >
            {isReady ? (
              <>
                <video 
                  ref={videoRef} autoPlay playsInline muted 
                  className="w-full h-full object-cover transition-transform duration-200"
                  style={{ transform: `scale(${digitalZoom})`, filter: `brightness(${brightness}%)` }} 
                />
                
                {focusState.phase === 'flash' && <div className="absolute inset-0 bg-white z-[60]" />}
                
                {/* SVG Layer */}
                <svg className="absolute inset-0 w-full h-full pointer-events-none z-20">
                  {mode === 'measuring' && (
                    <g>
                      <line x1={measurePoints.p1.x} y1={measurePoints.p1.y} x2={measurePoints.p2.x} y2={measurePoints.p2.y} stroke="#3B82F6" strokeWidth="2" />
                      <circle cx={measurePoints.p1.x} cy={measurePoints.p1.y} r="10" fill="#3B82F6" stroke="white" strokeWidth="2" className="pointer-events-auto cursor-grab active:cursor-grabbing ignore-focus" onPointerDown={e => handlePointerDown('m1', e)} />
                      <circle cx={measurePoints.p2.x} cy={measurePoints.p2.y} r="10" fill="#3B82F6" stroke="white" strokeWidth="2" className="pointer-events-auto cursor-grab active:cursor-grabbing ignore-focus" onPointerDown={e => handlePointerDown('m2', e)} />
                    </g>
                  )}
                </svg>

                {/* Focus UI */}
                <AnimatePresence>
                  {focusState.phase !== 'hidden' && focusState.phase !== 'flash' && (
                    <motion.div 
                      key={focusState.id} initial={{ scale: 1.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }}
                      style={{ left: focusState.x, top: focusState.y }}
                      className={`absolute w-12 h-12 border border-white/40 transform -translate-x-1/2 -translate-y-1/2 pointer-events-none z-30 transition-colors ${focusState.phase === 'success' ? 'border-amber-400 opacity-100' : 'animate-pulse'}`}
                    >
                      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-1 h-1 bg-current rounded-full" />
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* HUD Overlay - Central Crosshair */}
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 pointer-events-none opacity-20">
                  <div className="absolute top-4 left-0 w-8 h-px bg-white"></div>
                  <div className="absolute top-0 left-4 w-px h-8 bg-white"></div>
                </div>

                {/* Measuring Label (Inside Lens) */}
                {mode === 'measuring' && (
                  <div 
                    className="absolute hud-pill z-30 pointer-events-none translate-y-[-24px]"
                    style={{ left: (measurePoints.p1.x + measurePoints.p2.x) / 2, top: (measurePoints.p1.y + measurePoints.p2.y) / 2 }}
                  >
                    {measureData.label}
                  </div>
                )}
              </>
            ) : (
                <div className="flex flex-col items-center gap-4 text-white/20">
                    <Microscope size={80} strokeWidth={1} />
                    <span className="text-[10px] uppercase tracking-widest font-bold">Waiting for Optical Link</span>
                </div>
            )}
          </div>

          {/* Floating Bottom Console */}
          <div className="absolute bottom-12 left-1/2 -translate-x-1/2 flex items-center gap-12 bg-white/5 backdrop-blur-3xl border border-white/10 px-10 py-5 rounded-3xl z-10 shadow-2xl ignore-focus">
            <div className="flex flex-col">
              <span className="text-[10px] uppercase tracking-tighter opacity-40">Scale Reference</span>
              <div className="flex items-center gap-3 mt-2">
                <div className="w-32 h-1 bg-white/20 relative rounded-full">
                  <div className="absolute top-0 left-0 h-full bg-white rounded-full transition-all duration-300" style={{ width: scaleBarData.width }} />
                  <div className="absolute -bottom-4 left-0 text-[10px] font-mono opacity-60">0</div>
                  <div className="absolute -bottom-4 right-0 text-[10px] font-mono opacity-60">{scaleBarData.label}</div>
                </div>
              </div>
            </div>
            
            <div className="h-10 w-px bg-white/10" />
            
            <div className="flex gap-8">
              <div className="flex flex-col items-center gap-1.5 group cursor-pointer" onClick={takeSnapshot}>
                <div className="w-12 h-12 rounded-full border border-white/20 flex items-center justify-center group-hover:bg-whiteGroup-hover:border-white/40 group-active:scale-90 transition-all">
                   <div className="w-5 h-5 rounded-full border-2 border-white" />
                </div>
                <span className="text-[9px] uppercase tracking-widest opacity-40 group-hover:opacity-100 transition-opacity">Capture</span>
              </div>
              <div className="flex flex-col items-center gap-1.5 group cursor-pointer" onClick={() => setMode(mode === 'measuring' ? 'idle' : 'measuring')}>
                <div className={`w-12 h-12 rounded-full border flex items-center justify-center transition-all ${mode === 'measuring' ? 'bg-[#3B82F6] border-white text-white' : 'border-white/20 text-white group-hover:bg-white/10'}`}>
                   <Ruler size={20} />
                </div>
                <span className="text-[9px] uppercase tracking-widest opacity-40 group-hover:opacity-100 transition-opacity">Measure</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Controls Panel */}
        <div className="w-72 border-l border-white/10 flex flex-col z-10 backdrop-blur-sm bg-[#0F1115]/50">
          <div className="p-8 space-y-10 flex-1 overflow-y-auto custom-scrollbar">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-widest text-[#3B82F6] mb-8">Instrumentation</h2>
              
              <div className="space-y-8">
                <section>
                  <div className="flex justify-between items-center mb-3">
                    <label className="text-[10px] uppercase opacity-40">Exposure / Bright</label>
                    <span className="text-[10px] font-mono">{brightness}%</span>
                  </div>
                  <input 
                    type="range" min="30" max="250" value={brightness} 
                    onChange={(e) => setBrightness(parseInt(e.target.value))}
                    className="w-full h-1 bg-white/10 rounded-full appearance-none accent-[#3B82F6] cursor-pointer" 
                  />
                  <div className="flex justify-between mt-2 text-[10px] font-mono opacity-40">
                    <span>MIN</span>
                    <span>STD</span>
                    <span>MAX</span>
                  </div>
                </section>

                <section>
                  <label className="text-[10px] uppercase opacity-40 block mb-3">Lens Correction</label>
                  <div className="grid grid-cols-2 gap-3 text-white">
                    <div className="bg-white/5 p-4 rounded-xl border border-white/10 hover:border-white/30 transition-colors">
                      <div className="text-[10px] font-mono opacity-50 mb-1">D-PPI</div>
                      <div className="text-xl font-black">458</div>
                    </div>
                    <div className="bg-white/5 p-4 rounded-xl border border-white/10 hover:border-white/30 transition-colors">
                      <div className="text-[10px] font-mono opacity-50 mb-1">K-BASE</div>
                      <div className="text-xl font-black">.005</div>
                    </div>
                  </div>
                </section>

                <section className="pt-6 border-t border-white/10">
                  <label className="text-[10px] uppercase opacity-40 block mb-4 flex items-center gap-2">
                    <Activity size={12} className="text-[#3B82F6]" /> Telemetry Log
                  </label>
                  <div className="font-mono text-[9px] space-y-2 opacity-60">
                    <div className="flex justify-between border-b border-white/5 pb-1"><span>OPTIC:</span><span>ACTIVE</span></div>
                    <div className="flex justify-between border-b border-white/5 pb-1"><span>SENSOR:</span><span className="text-green-400">NOMINAL</span></div>
                    <div className="flex justify-between border-b border-white/5 pb-1"><span>SYNC:</span><span>120Hz</span></div>
                    <div className="flex justify-between"><span>LINK:</span><span>STABLE</span></div>
                  </div>
                </section>
              </div>
            </div>
          </div>
          
          <div className="p-8 border-t border-white/10">
            <button className="w-full py-4 bg-[#3B82F6] rounded-2xl font-black text-xs uppercase tracking-widest hover:bg-[#2563EB] transition-all shadow-lg shadow-blue-500/20 active:scale-[0.98]">
              Export Dataset
            </button>
          </div>
        </div>
      </div>

      {/* Startup & Error Overlays */}
      <AnimatePresence>
        {showStartup && (
          <motion.div 
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-[#0F1115]/95 backdrop-blur-xl flex items-center justify-center p-8"
          >
            <motion.div 
              initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }}
              className="bg-zinc-900 border border-white/10 p-12 rounded-[2.5rem] max-w-md w-full text-center shadow-2xl relative overflow-hidden"
            >
              <div className="absolute top-0 left-0 w-full h-1 bg-[#3B82F6] opacity-50" />
              <div className="w-24 h-24 bg-white/5 rounded-full flex items-center justify-center mx-auto mb-8 border border-white/10">
                <Beaker size={40} className="text-[#3B82F6]" />
              </div>
              <h2 className="text-3xl font-black mb-3 tracking-tight">MicroOptics Engine</h2>
              <p className="text-gray-400 mb-10 text-sm font-medium tracking-wide">Initializing advanced measurement substrate. Verify hardware profile.</p>
              <div className="space-y-4">
                <button 
                  onClick={() => handleStartupChoice('ipad')}
                  className="w-full py-5 bg-[#3B82F6] hover:bg-[#2563EB] rounded-2xl font-black text-xs uppercase tracking-widest transition-all shadow-xl shadow-blue-600/30 flex items-center justify-center gap-3"
                >
                  <Tablet size={18} /> Load iPad Profile
                </button>
                <button 
                  onClick={() => handleStartupChoice('custom')}
                  className="w-full py-5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-2xl font-bold text-xs uppercase tracking-widest transition-all"
                >
                  Skip Optimization
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Preview Dialog */}
      <AnimatePresence>
        {previewImage && (
          <motion.div 
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] bg-black/95 backdrop-blur-3xl p-12 flex flex-col items-center justify-center"
          >
            <div className="relative max-w-4xl w-full">
              <motion.img 
                src={previewImage} initial={{ scale: 0.9, y: 20 }} animate={{ scale: 1, y: 0 }}
                className="w-full h-full object-contain rounded-3xl shadow-[0_0_80px_rgba(59,130,246,0.3)] border border-white/10" 
              />
              <button 
                onClick={() => setPreviewImage(null)}
                className="absolute -top-6 -right-6 bg-white text-black p-4 rounded-full shadow-2xl active:scale-90 transition-transform"
              >
                <X size={24} />
              </button>
            </div>
            
            <div className="mt-12 flex gap-6">
              <button onClick={() => setPreviewImage(null)} className="px-10 py-5 bg-white/10 rounded-2xl font-black text-xs uppercase tracking-widest">Discard</button>
              <a href={previewImage} download="specimen_scan.jpg" className="px-10 py-5 bg-[#3B82F6] rounded-2xl font-black text-xs uppercase tracking-widest flex items-center gap-2">
                <Download size={18} /> Save Scan
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {cameraError && (
        <div className="fixed inset-0 z-[200] bg-[#0F1115] flex flex-col items-center justify-center p-12 text-center">
          <XCircle size={64} className="text-red-500 mb-6" />
          <h2 className="text-2xl font-black mb-3">Hardware Failure</h2>
          <p className="text-gray-400 mb-8 max-w-sm">{cameraError}</p>
          <button onClick={() => window.location.reload()} className="px-8 py-4 bg-white/5 border border-white/10 rounded-2xl uppercase text-xs font-black tracking-widest">Recycle Power</button>
        </div>
      )}
    </div>
  );
}

