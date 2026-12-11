import { Suspense, useLayoutEffect, useRef, useState } from 'react'
import { GlassAction, afterSweep } from './material'
import { Button } from './ui'

type Props = {
  dialog: React.RefObject<HTMLDialogElement | null>
  tone: string
  setTone: (tone: string) => void
  material: string
  setMaterial: (value: string) => void
  forced: boolean
  onForce: (value: boolean) => void
  lost: boolean
}
const crimson = ['#46000b', '#a00019', '#ed1236', '#ff8391']

export function Appearance({
  dialog,
  tone,
  setTone,
  material,
  setMaterial,
  forced,
  onForce,
  lost,
}: Props) {
  const toggle = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [step, setStep] = useState<
    'settings' | 'confirm' | 'pending' | 'success'
  >('settings')
  const confirming = step !== 'settings'
  const busy = step === 'pending' || step === 'success'
  useLayoutEffect(() => {
    if (!dialog.current?.open) return
    if (step === 'confirm') cancel.current?.focus()
    if (step === 'settings') toggle.current?.focus()
    if (step === 'success')
      return afterSweep(() => {
        dialog.current?.close()
        setStep('settings')
      })
  }, [step])
  return (
    <>
      <Button onPress={() => dialog.current?.showModal()}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" stroke="none" />
        </svg>
        外观
      </Button>
      <dialog
        ref={dialog}
        className={confirming ? 'forceEffects' : 'appearance'}
        role={confirming ? 'alertdialog' : 'dialog'}
        aria-labelledby="appearanceTitle"
        aria-describedby={confirming ? 'forceInfo' : undefined}
        onCancel={(event) => {
          if (!confirming) return
          event.preventDefault()
          if (!busy) setStep('settings')
        }}
      >
        {confirming ? (
          <>
            <div className="forceIntro">
              <h2 id="appearanceTitle">强制全开特效？</h2>
              <p id="forceInfo">
                开启后控件将变为暗红色。全效玻璃可能增加耗电和发热，或使滚动变慢。
              </p>
            </div>
            <Suspense fallback={<span role="status">正在准备特效…</span>}>
              <GlassAction
                size="lg"
                material="tinted"
                className="forceAction"
                onAction={() => setStep('pending')}
                pendingLabel="正在开启"
                successLabel="已开启"
                sweep={{
                  from: 'center',
                  colors: crimson,
                  change: () => {
                    onForce(true)
                    setStep('success')
                  },
                }}
              >
                确认开启
              </GlassAction>
            </Suspense>
            <button
              type="button"
              className="cancelForce"
              disabled={busy}
              ref={cancel}
              onClick={() => setStep('settings')}
            >
              取消
            </button>
          </>
        ) : (
          <>
            <h2 id="appearanceTitle">外观</h2>
            <label>
              明暗模式
              <select value={tone} onChange={(e) => setTone(e.target.value)}>
                <option value="system">跟随系统</option>
                <option value="dark">深色</option>
                <option value="light">浅色</option>
              </select>
            </label>
            <label>
              材质
              <select
                value={forced ? 'full' : material}
                disabled={forced}
                onChange={(e) => setMaterial(e.target.value)}
              >
                <option value="full">完整玻璃（默认）</option>
                <option value="light">轻量玻璃</option>
                <option value="solid">减少透明效果</option>
              </select>
            </label>
            <label className="forceToggle">
              <input
                type="checkbox"
                ref={toggle}
                checked={forced}
                onChange={(e) =>
                  e.target.checked ? setStep('confirm') : onForce(false)
                }
              />
              强制全开特效
            </label>
            {lost && (
              <p role="status">
                图形加速已中断，正在使用轻量效果。刷新页面可重试。
              </p>
            )}
            <Button onPress={() => dialog.current?.close()}>完成</Button>
          </>
        )}
      </dialog>
    </>
  )
}
