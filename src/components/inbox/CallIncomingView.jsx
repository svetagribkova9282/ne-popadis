import { Card } from '@/components/ui/card'
import { CallTranscriptView } from './CommunicationView.jsx'

export function CallIncomingView({ scenario, messages, renderSegment, renderVisual }) {
  const callScreen = scenario.presentation?.callScreen
  const callerLabel = callScreen?.callerLabel ?? messages[0]?.speaker ?? 'Неизвестный номер'
  const statusLabel = callScreen?.statusLabel ?? 'Разговор представлен как учебная расшифровка'
  return <>
    <Card className="incoming-call-card">
      <p className="eyebrow">ИГРОВАЯ СИМУЛЯЦИЯ · НЕ НАСТОЯЩИЙ ЗВОНОК</p>
      <div className="incoming-call-status"><span className="call-status-dot" aria-hidden="true" />Входящий звонок</div>
      <strong className="incoming-caller">{callerLabel}</strong>
      <span className="incoming-call-note">{statusLabel}</span>
      <h2 className="incoming-call-title">{scenario.title}</h2>
    </Card>
    {messages.length > 0 && <CallTranscriptView messages={messages} renderSegment={renderSegment} renderVisual={renderVisual} />}
  </>
}
