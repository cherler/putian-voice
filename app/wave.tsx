'use client'
import { useEffect, useRef } from 'react'
export function Wave({ peaks, live }: { peaks: number[]; live: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const draw = () => {
      const width = el.clientWidth,
        height = el.clientHeight,
        dpr = Math.min(devicePixelRatio || 1, 2)
      el.width = Math.round(width * dpr)
      el.height = Math.round(height * dpr)
      const ctx = el.getContext('2d')
      if (!ctx || !width) return
      ctx.scale(dpr, dpr)
      const middle = height / 2
      ctx.strokeStyle = '#395e57'
      ctx.lineWidth = 1
      for (let i = 0; i < 11; i++) {
        const x = Math.round(1 + ((width - 2) * i) / 10) + 0.5
        ctx.beginPath()
        ctx.moveTo(x, 4)
        ctx.lineTo(x, height - 4)
        ctx.stroke()
      }
      ctx.strokeStyle = '#4d7268'
      ctx.setLineDash([2, 4])
      ctx.beginPath()
      ctx.moveTo(0, middle)
      ctx.lineTo(width, middle)
      ctx.stroke()
      ctx.setLineDash([])
      if (!peaks.length) return
      const n = Math.min(100, Math.floor(width / 3.4)),
        gap = width / n
      ctx.strokeStyle = live ? '#ffab89' : '#b6f0ce'
      ctx.lineWidth = Math.max(2, gap * 0.5)
      ctx.lineCap = 'round'
      for (let i = 0; i < n; i++) {
        const val = peaks[Math.floor((i * peaks.length) / n)] || 0
        const h = Math.max(1, Math.min(1, val) * (middle - 3))
        const x = (i + 0.5) * gap
        ctx.beginPath()
        ctx.moveTo(x, middle - h)
        ctx.lineTo(x, middle + h)
        ctx.stroke()
      }
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(el)
    return () => ro.disconnect()
  }, [peaks, live])
  return (
    <canvas
      className="wave"
      ref={ref}
      aria-label={
        live
          ? '麦克风实时音量波形'
          : peaks.length
            ? '当前录音的波形'
            : '等待音频输入'
      }
    />
  )
}
