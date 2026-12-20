/**
 * cn-frontier desktop delivery badge.
 *
 * Shown on every completed turn. The host hook records an evidence stamp for
 * the turn only when tests actually ran or a valid receipt was read; anything
 * else is shown as 裸答. This client never upgrades a level on its own.
 */
window.__ModuleLoader__.load({
  id: 'dsh-cn-frontier-desktop',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const ROUTE = '/cn-frontier/delivery'
    const DOT = { bare: 'var(--dsw-alias-label-tertiary, #8a8a8a)', self: '#c98a1b', cross_family: '#3b82f6', hashed: '#2f9e44' }

    function visual(stamp) {
      const label = stamp && typeof stamp.label === 'string' ? stamp.label : '裸答'
      const reviewLabel = stamp && typeof stamp.reviewLabel === 'string' ? stamp.reviewLabel : ''
      const tier = stamp && typeof stamp.tier === 'string' && Object.prototype.hasOwnProperty.call(DOT, stamp.tier) ? stamp.tier : 'bare'
      const parts = [label]
      if (reviewLabel && reviewLabel !== label) parts.push(reviewLabel)
      return { tier, text: '交付等级：' + parts.join(' · ') }
    }

    function DeliveryBadge(props) {
      const sessionId = props.sessionId
      const turn = props.turn && props.turn.turn !== undefined ? String(props.turn.turn) : ''
      const [state, setState] = useState({ loading: true, stamp: null })
      useEffect(() => {
        if (!sessionId || !turn) { setState({ loading: false, stamp: null }); return undefined }
        let alive = true
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        setState({ loading: true, stamp: null })
        fetch(ROUTE + '?session=' + encodeURIComponent(String(sessionId)) + '&turn=' + encodeURIComponent(turn), {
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
      }, [sessionId, turn])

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

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'dsh-cn-frontier-desktop/delivery-badge',
          order: 30,
          inject: sessionId => ({ sessionId }),
        }, DeliveryBadge))
      },
    }
  },
})
