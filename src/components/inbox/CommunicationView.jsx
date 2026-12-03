import { Card } from '@/components/ui/card'
import { getScenarioFormat } from '../../data/scenario-schema.js'

function MessageText({ message, renderSegment }) {
  return <p className="message-text">{(message.segments ?? []).map(renderSegment)}</p>
}

function VisualCues({ message, renderVisual }) {
  if (!message.visuals?.length) return null
  return <div className="physical-cues" aria-label="Детали изображения">
    {message.visuals.map(renderVisual)}
  </div>
}

function MessageHeader({ message, channel }) {
  return <div className="message-header"><span className="speaker">{message.speaker}</span>{channel && <span className="channel-tag">{channel}</span>}</div>
}

function MessengerView({ messages, renderSegment, renderVisual, review }) {
  return <section className={`communication messenger-view ${review ? 'is-review' : ''}`} aria-label="Переписка в мессенджере">
    <div className="messenger-topline"><span className="messenger-avatar" aria-hidden="true">•••</span><div><strong>Переписка</strong><small>Учебная симуляция</small></div></div>
    <div className="messenger-thread">{messages.map((message, index) => <article className={`chat-message ${message.side === 'outgoing' ? 'chat-outgoing' : 'chat-incoming'}`} key={message.id ?? index}>
      <span className="chat-speaker">{message.speaker}</span><MessageText message={message} renderSegment={renderSegment} /><VisualCues message={message} renderVisual={renderVisual} />
    </article>)}</div>
  </section>
}

function SmsView({ messages, renderSegment, renderVisual, review }) {
  return <section className={`communication sms-view ${review ? 'is-review' : ''}`} aria-label="SMS-сообщение">
    <div className="sms-device-bar"><span>Сообщения</span><small>Учебная симуляция</small></div>
    <div className="sms-thread">{messages.map((message, index) => <article className="sms-message" key={message.id ?? index}>
      <MessageHeader message={message} />
      <MessageText message={message} renderSegment={renderSegment} />
      <VisualCues message={message} renderVisual={renderVisual} />
    </article>)}</div>
  </section>
}

function ListingView({ messages, renderSegment, renderVisual, review }) {
  const offerKinds = new Set(['offer-title', 'offer-price', 'offer-description', 'offer-seller'])
  const offer = messages.filter((message) => offerKinds.has(message.kind))
  const conversation = messages.filter((message) => !offerKinds.has(message.kind))
  const hasStructuredOffer = offer.length > 0
  if (!hasStructuredOffer) {
    return <section className={`communication listing-view ${review ? 'is-review' : ''}`} aria-label="Объявление">
      <article className="listing-offer legacy-listing-offer">
        <p className="eyebrow">ОБЪЯВЛЕНИЕ</p>
        {messages.map((message, index) => <div className="listing-description" key={message.id ?? index}>
          <MessageHeader message={message} />
          <MessageText message={message} renderSegment={renderSegment} />
          <VisualCues message={message} renderVisual={renderVisual} />
        </div>)}
      </article>
    </section>
  }
  return <section className={`communication listing-view ${review ? 'is-review' : ''}`} aria-label="Объявление и переписка">
    <Card className="listing-offer">
      <p className="eyebrow">ПРЕДЛОЖЕНИЕ · УЧЕБНАЯ СИМУЛЯЦИЯ</p>
      {offer.map((message, index) => <div className={`listing-field listing-${message.kind}`} key={message.id ?? index}>
        {message.kind !== 'offer-title' && <span className="listing-field-label">{message.kind === 'offer-price' ? 'Цена' : message.kind === 'offer-seller' ? 'Продавец' : 'Описание'}</span>}
        <MessageText message={message} renderSegment={renderSegment} /><VisualCues message={message} renderVisual={renderVisual} />
      </div>)}
    </Card>
    {conversation.length > 0 && <div className="listing-conversation"><p className="eyebrow">ПОСЛЕДУЮЩАЯ ПЕРЕПИСКА</p>{conversation.map((message, index) => <article className="listing-chat-message" key={message.id ?? index}>
      <MessageHeader message={message} /><MessageText message={message} renderSegment={renderSegment} /><VisualCues message={message} renderVisual={renderVisual} />
    </article>)}</div>}
  </section>
}

function PhysicalView({ messages, renderSegment, renderVisual, review }) {
  return <section className={`communication physical-view ${review ? 'is-review' : ''}`} aria-label="Физический предмет">
    <div className="physical-artifact"><div className="physical-label"><span className="eyebrow">УЧЕБНАЯ СИМУЛЯЦИЯ · ФИЗИЧЕСКИЙ ПРЕДМЕТ</span><strong>{messages[0]?.speaker || 'Предмет в ситуации'}</strong></div>
      {messages.map((message, index) => <article className="physical-note" key={message.id ?? index}>
        <MessageText message={message} renderSegment={renderSegment} /><VisualCues message={message} renderVisual={renderVisual} />
      </article>)}
    </div>
  </section>
}

function MixedView({ messages, renderSegment, renderVisual, review }) {
  const sms = messages.filter((message) => message.kind === 'sms')
  const calls = messages.filter((message) => message.kind !== 'sms')
  return <section className={`communication mixed-view ${review ? 'is-review' : ''}`} aria-label="SMS и телефонный разговор">
    {sms.length > 0 && <div className="mixed-sms"><p className="eyebrow">СНАЧАЛА · SMS</p>{sms.map((message, index) => <article className="sms-message" key={message.id ?? index}><MessageHeader message={message} /><MessageText message={message} renderSegment={renderSegment} /></article>)}</div>}
    {calls.length > 0 && <div className="mixed-call"><p className="eyebrow">ЗАТЕМ · ЗВОНОК</p>{calls.map((message, index) => <article className="call-transcript-message" key={message.id ?? index}><MessageHeader message={message} /><MessageText message={message} renderSegment={renderSegment} /></article>)}</div>}
  </section>
}

export function CallTranscriptView({ messages, renderSegment, renderVisual, review, showLabel = true }) {
  return <Card className={`scenario-card call-transcript-card ${review ? 'is-review' : ''}`} aria-label="Расшифровка телефонного разговора">
    {showLabel && <p className="eyebrow">РАСШИФРОВКА РАЗГОВОРА</p>}
    {messages.map((message, index) => <article className="message call-transcript-message" key={message.id ?? index}>
      <MessageHeader message={message} channel="звонок" />
      <MessageText message={message} renderSegment={renderSegment} />
      <VisualCues message={message} renderVisual={renderVisual} />
    </article>)}
  </Card>
}

export function CommunicationView({ scenario, messages, renderSegment, renderVisual, review = false }) {
  const props = { messages, renderSegment, renderVisual, review }
  const format = getScenarioFormat(scenario)
  if (format === 'messenger') return <MessengerView {...props} />
  if (format === 'sms') return <SmsView {...props} />
  if (format === 'listing') return <ListingView {...props} />
  if (format === 'physical') return <PhysicalView {...props} />
  if (format === 'mixed') return <MixedView {...props} />
  if (format === 'call') return <CallTranscriptView {...props} showLabel={!review} />
  return <Card className="scenario-card"><p className="eyebrow">СИТУАЦИЯ</p><h2>{scenario.title}</h2>{messages.map((message, index) => <article className="message" key={message.id ?? index}><MessageHeader message={message} channel={scenario.channel} /><MessageText message={message} renderSegment={renderSegment} /><VisualCues message={message} renderVisual={renderVisual} /></article>)}</Card>
}
