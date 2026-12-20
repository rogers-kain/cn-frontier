/**
 * cn-frontier desktop UI: an honest four-level delivery badge and a one-click
 * workspace mode switch. The badge never upgrades a level on its own; the
 * switch changes only this session's workspace through the host route.
 */
window.__ModuleLoader__.load({
  id: 'dsh-cn-frontier-desktop',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const DELIVERY_ROUTE = '/cn-frontier/delivery'
    const MODE_ROUTE = '/cn-frontier/mode'
    const MODE_EVENT = 'cn-frontier:mode-changed'
    const DOT = { bare: 'var(--dsw-alias-label-tertiary, #8a8a8a)', self: '#c98a1b', cross_family: '#3b82f6', hashed: '#2f9e44' }

    function visual(stamp) {
      const label = stamp && typeof stamp.label === 'string' ? stamp.label : '裸答'
      const reviewLabel = stamp && typeof stamp.reviewLabel === 'string' ? stamp.reviewLabel : ''
      const tier = stamp && typeof stamp.tier === 'string' && Object.prototype.hasOwnProperty.call(DOT, stamp.tier) ? stamp.tier : 'bare'
      const parts = [label]
      if (reviewLabel && reviewLabel !== label) parts.push(reviewLabel)
      return { tier, text: '交付等级：' + parts.join(' · ') }
    }

    function announceMode(sessionId, mode) {
      try {
        if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: { sessionId: String(sessionId), mode } }))
        }
      } catch (error) { void error /* UI refresh is best-effort; the host state is authoritative */ }
    }

    function DeliveryBadge(props) {
      const sessionId = props.sessionId
      const turn = props.turn && props.turn.turn !== undefined ? String(props.turn.turn) : ''
      const [state, setState] = useState({ loading: true, stamp: null })
      const [revision, setRevision] = useState(0)
      useEffect(() => {
        if (!sessionId || typeof window.addEventListener !== 'function') return undefined
        const onModeChanged = event => {
          const detail = event && event.detail
          if (detail && String(detail.sessionId) === String(sessionId)) setRevision(value => value + 1)
        }
        window.addEventListener(MODE_EVENT, onModeChanged)
        return () => { if (typeof window.removeEventListener === 'function') window.removeEventListener(MODE_EVENT, onModeChanged) }
      }, [sessionId])
      useEffect(() => {
        if (!sessionId || !turn) { setState({ loading: false, stamp: null }); return undefined }
        let alive = true
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        setState({ loading: true, stamp: null })
        fetch(DELIVERY_ROUTE + '?session=' + encodeURIComponent(String(sessionId)) + '&turn=' + encodeURIComponent(turn), {
          credentials: 'same-origin', headers: { accept: 'application/json' }, signal: controller ? controller.signal : undefined,
        }).then(response => {
          if (!response.ok) throw new Error('HTTP ' + response.status)
          return response.json()
        }).then(payload => {
          if (!alive) return
          if (!payload || payload.ok !== true || !payload.stamp) throw new Error('malformed stamp')
          setState({ loading: false, stamp: payload.stamp })
        }).catch(() => {
          if (!alive) return
          setState({ loading: false, stamp: null, failed: true })
        })
        return () => { alive = false; if (controller) controller.abort() }
      }, [sessionId, turn, revision])

      if (state.loading) {
        return h('div', { 'data-cn-frontier-delivery': 'loading', style: { display: 'flex', justifyContent: 'flex-end', padding: '2px 2px 0', fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' } }, '交付等级读取中…')
      }
      const stamp = state.stamp || {
        tier: 'bare', label: '裸答', reviewLabel: '未复核', detail: state.failed ? '无法读取本轮的交付状态，保守按裸答处理。' : '本轮没有可用的交付证据回执。',
      }
      const view = visual(stamp)
      const detail = typeof stamp.detail === 'string' && stamp.detail ? stamp.detail : '本轮没有记录到跨族盲审或带证据哈希的交付回执。'
      const title = view.text + '\n' + detail + '\n（仅「跨族盲审」表示另一模型家族复核过；fixture 本地测试不等于 live 盲审。）'
      return h('div', {
        'data-cn-frontier-delivery': view.tier,
        title,
        'aria-label': title.replace(/\n/g, '。'),
        style: {
          display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6,
          padding: '2px 2px 0', fontSize: 11, lineHeight: '18px',
          color: view.tier === 'bare' ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-label-secondary)',
          cursor: 'help', userSelect: 'none',
        },
      }, [
        h('span', { key: 'dot', 'aria-hidden': 'true', style: { width: 6, height: 6, borderRadius: '50%', background: DOT[view.tier] || DOT.bare, opacity: view.tier === 'bare' ? 0.55 : 1 } }),
        h('span', { key: 'text' }, view.text),
      ])
    }

    function ModeToggle(props) {
      const sessionId = props.sessionId
      const [state, setState] = useState({ loading: true, mode: null, busy: false, error: '', detail: '', canSwitch: true, announced: false, readFailed: false })
      useEffect(() => {
        if (!sessionId) { setState({ loading: false, mode: null, busy: false, error: '', detail: '', canSwitch: false, announced: false, readFailed: false }); return undefined }
        let alive = true
        setState(prior => ({ ...prior, loading: true, busy: false, error: '', readFailed: false }))
        fetch(MODE_ROUTE + '?session=' + encodeURIComponent(String(sessionId)), { credentials: 'same-origin', headers: { accept: 'application/json' } })
          .then(response => {
            if (!response.ok) throw new Error('HTTP ' + response.status)
            return response.json()
          }).then(payload => {
            if (!alive) return
            if (!payload || payload.ok !== true || (payload.mode !== 'bare' && payload.mode !== 'guarded')) throw new Error('malformed mode')
            setState({ loading: false, mode: payload.mode, busy: false, error: '', detail: typeof payload.detail === 'string' ? payload.detail : '', canSwitch: payload.canSwitch !== false, announced: payload.canSwitch !== false, readFailed: false })
          }).catch(() => {
            if (alive) setState({ loading: false, mode: null, busy: false, error: '', detail: '', canSwitch: false, announced: false, readFailed: true })
          })
        return () => { alive = false }
      }, [sessionId])
      if (!sessionId) return null
      const mode = state.mode === 'bare' || state.mode === 'guarded' ? state.mode : null
      const target = mode === 'bare' ? 'guarded' : 'bare'
      const locked = state.canSwitch === false
      const disabled = state.loading === true || state.busy === true || !mode || locked
      const error = typeof state.error === 'string' ? state.error : ''
      const baseLabel = mode === 'bare' ? '模式：只裸答' + (locked ? '（已锁定）' : '')
        : mode === 'guarded' ? '模式：复核' + (locked ? '（已锁定）' : '') : '模式不可用'
      const label = state.loading ? '模式读取中…'
        : state.busy ? '切换中…'
          : baseLabel + (mode && error ? ' · 切换失败' : '')
      const detail = typeof state.detail === 'string' ? state.detail : ''
      const title = state.loading ? '正在读取本工作区的核验模式。'
        : !mode ? '无法读取当前核验模式；未做任何切换。'
          : error ? '切换没有成功，当前模式未改变：' + error + (detail ? '（' + detail + '）' : '')
            : locked ? ('当前模式由 CN_FRONTIER_MODE 环境变量锁定，无法从界面切换。' + (detail ? ' ' + detail : ''))
              : mode === 'bare' ? '当前只裸答：直接回答，不自动核验、不复核、不生成回执。点击切回复核模式。'
                : '当前为复核模式：按工作区规则自动核验并如实标注交付等级。点击切到只裸答（不跑核验、不调用复核）。'
      const toggle = async () => {
        if (disabled) return
        setState(prior => ({ ...prior, busy: true, error: '' }))
        try {
          const response = await fetch(MODE_ROUTE + '?session=' + encodeURIComponent(String(sessionId)) + '&mode=' + encodeURIComponent(target), {
            method: 'POST', credentials: 'same-origin', headers: { accept: 'application/json' },
          })
          let payload = null
          try { payload = await response.json() } catch (error) { void error /* a non-JSON error body is reported by HTTP status below */ }
          if (!response.ok || !payload || payload.ok !== true || (payload.mode !== 'bare' && payload.mode !== 'guarded')) {
            const message = payload && typeof payload.error === 'string' ? payload.error : 'HTTP ' + response.status
            const why = payload && typeof payload.detail === 'string' && payload.detail ? payload.detail : message
            throw new Error(why)
          }
          const nextCanSwitch = payload.canSwitch !== false
          setState({ loading: false, mode: payload.mode, busy: false, error: '', detail: typeof payload.detail === 'string' ? payload.detail : '', canSwitch: nextCanSwitch, announced: nextCanSwitch, readFailed: false })
          announceMode(String(sessionId), payload.mode)
        } catch (error) {
          const message = error && typeof error.message === 'string' && error.message ? error.message : 'unknown error'
          setState(prior => ({ ...prior, busy: false, error: '切换失败：' + message }))
        }
      }
      const tone = mode === 'bare'
        ? { border: 'var(--dsw-alias-border-warning, rgba(201, 138, 27, 0.55))', background: 'var(--dsw-alias-bg-warning, rgba(201, 138, 27, 0.12))', color: 'var(--dsw-alias-label-warning, #b7791f)', dot: '#c98a1b' }
        : { border: 'var(--dsw-alias-border-default, rgba(128, 128, 128, 0.35))', background: 'transparent', color: 'var(--dsw-alias-label-secondary, inherit)', dot: mode === 'guarded' ? '#2f9e44' : 'var(--dsw-alias-label-tertiary, #8a8a8a)' }
      return h('button', {
        type: 'button',
        'data-cn-frontier-mode': mode || 'unknown',
        'data-cn-frontier-mode-target': mode ? target : '',
        'data-cn-frontier-mode-busy': state.busy === true ? 'true' : 'false',
        disabled,
        title,
        'aria-label': title + (mode && !locked ? '。按钮文字：' + label : ''),
        onClick: toggle,
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 10px', margin: 0,
          borderRadius: 999, border: '1px solid ' + (error ? 'var(--dsw-alias-border-error, #d9480f)' : tone.border),
          background: tone.background, color: error ? 'var(--dsw-alias-label-error, #d9480f)' : tone.color,
          font: 'inherit', fontSize: 12, lineHeight: '26px', whiteSpace: 'nowrap', userSelect: 'none',
          cursor: disabled ? (state.busy || state.loading ? 'progress' : 'not-allowed') : 'pointer',
          opacity: state.loading ? 0.6 : 1,
        },
      }, [
        h('span', { key: 'dot', 'aria-hidden': 'true', style: { width: 6, height: 6, borderRadius: '50%', background: error ? '#d9480f' : tone.dot } }),
        h('span', { key: 'label' }, label),
      ])
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'dsh-cn-frontier-desktop/delivery-badge',
          order: 30,
          inject: sessionId => ({ sessionId }),
        }, DeliveryBadge))
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'dsh-cn-frontier-desktop/mode-toggle',
          order: 20,
          inject: sessionId => ({ sessionId }),
        }, ModeToggle))
      },
    }
  },
})
