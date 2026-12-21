import { useEffect, useMemo, useState } from 'react'
import { PIN_DATA } from '../../config'
import {
  emptyNeeds,
  findParts,
  hasNeeds,
  needsOfBoard,
  PACKAGE_KIND_LABELS,
  PACKAGE_KINDS,
  SUMMARY_KINDS,
  type CountedKind,
  type McuNeeds,
  type McuSummary,
  type PackageKind,
  type PartRow,
} from '../../core/summary'
import { naturalCompare } from '../../core/util'
import { customMcuRefs, loadCustomParts, loadMcuIndex, loadMcuSummaries } from '../../data/pinData'
import { setMcu } from '../../state/actions'
import { currentBoard, useStore } from '../../state/store'
import { Dialog } from '../common'

/** Column and field names. The long forms ("CAN / CAN FD") do not fit a column head. */
const KIND_NAMES: Record<CountedKind, string> = { spi: 'SPI', i2c: 'I2C', uart: 'UART', can: 'CAN', sdmmc: 'SD/MMC', qspi: 'QSPI', usb: 'USB' }

const LIMIT = 150

function sameNeeds(a: McuNeeds, b: McuNeeds): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** A count that is empty at zero, so the needs that are set stand out. */
function CountField({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (value: number) => void }) {
  return (
    <label className="need">
      <span className="field-label">{label}</span>
      <input
        className="input input-sm"
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        placeholder="0"
        value={value === 0 ? '' : value}
        onChange={(event) => {
          const next = Math.floor(Number(event.target.value))
          onChange(Number.isFinite(next) ? Math.min(max, Math.max(0, next)) : 0)
        }}
      />
    </label>
  )
}

function Count({ value, suffix }: { value: number; suffix?: string }) {
  return value === 0 ? <span className="part-none">–</span> : <>{suffix ? `${value} ${suffix}` : value}</>
}

function PartCells({ summary, needs }: { summary: McuSummary | null; needs: McuNeeds }) {
  if (!summary) {
    return (
      <td colSpan={SUMMARY_KINDS.length + 3} className="part-none">
        Could not be read
      </td>
    )
  }
  return (
    <>
      <td>{summary.package}</td>
      <td className="num">{summary.io}</td>
      {SUMMARY_KINDS.map((kind) => (
        <td key={kind} className="num">
          {kind === 'can' ? (
            <Count value={needs.canFdOnly ? summary.canFd : summary.offers.can} suffix={summary.canFd > 0 ? 'FD' : undefined} />
          ) : (
            <Count value={summary.offers[kind]} />
          )}
        </td>
      ))}
      <td className="num">
        <Count value={summary.adc} />
      </td>
    </>
  )
}

export function McuPicker({ boardId, current, onClose }: { boardId: string; current: string | null; onClose: () => void }) {
  const board = useStore((state) => currentBoard(state.boards[boardId]))
  const fromBoard = useMemo(() => (board ? needsOfBoard(board) : emptyNeeds()), [board])

  const [query, setQuery] = useState('')
  const [needs, setNeeds] = useState<McuNeeds>(fromBoard)
  const [refs, setRefs] = useState<string[] | null>(null)
  const [summaries, setSummaries] = useState<Map<string, McuSummary> | null>(null)
  const [custom, setCustom] = useState<PartRow[]>(() => customMcuRefs().map((ref) => ({ ref, summary: null, custom: true })))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    loadMcuIndex().then(setRefs, (reason: unknown) => setError(String(reason)))
    loadMcuSummaries().then(
      (loaded) => setSummaries(loaded.summaries),
      () => setError('What each part offers could not be loaded, so parts can only be found by name.'),
    )
    void loadCustomParts().then(setCustom)
  }, [])

  const choose = (ref: string | null) => {
    setMcu(boardId, ref)
    onClose()
  }

  const filtering = hasNeeds(needs)
  const list = useMemo(
    () => (refs ? findParts({ refs, summaries: summaries ?? new Map(), custom }, query, summaries ? needs : emptyNeeds(), LIMIT) : null),
    [refs, summaries, custom, query, needs],
  )
  const families = useMemo(() => [...new Set([...(summaries?.values() ?? [])].map((summary) => summary.family))].sort(naturalCompare), [summaries])
  const total = (refs?.length ?? 0) + custom.length
  const setOffer = (kind: CountedKind, value: number) =>
    setNeeds((before) => ({ ...before, offers: { ...before.offers, [kind]: value }, canFdOnly: kind === 'can' && value === 0 ? false : before.canFdOnly }))

  return (
    <Dialog
      title="Choose MCU"
      onClose={onClose}
      wide
      footer={
        <button type="button" className="btn" onClick={() => choose(null)} disabled={current === null}>
          No MCU yet
        </button>
      }
    >
      <input
        className="input"
        autoFocus
        placeholder="Search by name, e.g. H753ZI or STM32G474RE"
        aria-label="Search MCUs"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error && <div className="notice notice-error">{error}</div>}

      <fieldset className="needs" disabled={!summaries}>
        <legend className="section-title">What the board needs, at least</legend>
        <div className="needs-row">
          {SUMMARY_KINDS.map((kind) => (
            <CountField key={kind} label={KIND_NAMES[kind]} value={needs.offers[kind]} max={20} onChange={(value) => setOffer(kind, value)} />
          ))}
          <CountField label="ADC inputs" value={needs.adc} max={99} onChange={(adc) => setNeeds((before) => ({ ...before, adc }))} />
          <CountField label="I/O pins" value={needs.io} max={999} onChange={(io) => setNeeds((before) => ({ ...before, io }))} />
        </div>
        <div className="needs-row">
          <label className="need need-wide">
            <span className="field-label">Package</span>
            <select
              className="select input-sm"
              value={needs.package ?? ''}
              onChange={(event) => setNeeds((before) => ({ ...before, package: (event.target.value || null) as PackageKind | null }))}
            >
              <option value="">Any</option>
              {PACKAGE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {PACKAGE_KIND_LABELS[kind]}
                </option>
              ))}
            </select>
          </label>
          <label className="need need-wide">
            <span className="field-label">Family</span>
            <select className="select input-sm" value={needs.family ?? ''} onChange={(event) => setNeeds((before) => ({ ...before, family: event.target.value || null }))}>
              <option value="">Any</option>
              {families.map((family) => (
                <option key={family} value={family}>
                  {family}
                </option>
              ))}
            </select>
          </label>
          <label className="need-check" title={needs.offers.can === 0 ? 'Set how many CAN buses the board needs first' : undefined}>
            <input
              type="checkbox"
              checked={needs.canFdOnly}
              disabled={needs.offers.can === 0}
              onChange={(event) => setNeeds((before) => ({ ...before, canFdOnly: event.target.checked }))}
            />
            CAN FD only
          </label>
          <span className="needs-actions">
            <button type="button" className="btn btn-ghost btn-sm" disabled={sameNeeds(needs, fromBoard)} onClick={() => setNeeds(fromBoard)}>
              This board's buses
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!filtering} onClick={() => setNeeds(emptyNeeds())}>
              Clear
            </button>
          </span>
        </div>
      </fieldset>

      <p className="small muted part-count" role="status">
        {!list
          ? error
            ? ''
            : 'Loading the part list…'
          : filtering && summaries
            ? `${list.matches.toLocaleString('en')} of ${total.toLocaleString('en')} parts offer at least this${list.matches > 1 ? ', smallest first' : ''}.`
            : query.trim()
              ? `${list.matches.toLocaleString('en')} of ${total.toLocaleString('en')} parts match the name.`
              : `${total.toLocaleString('en')} parts, by name.`}
        {list && list.matches > list.rows.length ? ` Showing the first ${list.rows.length}.` : ''}
      </p>

      <div className="part-list">
        <table className="part-table">
          <thead>
            <tr>
              <th scope="col">Part</th>
              <th scope="col">Package</th>
              <th scope="col" className={needs.io > 0 ? 'num needed' : 'num'}>
                I/O
              </th>
              {SUMMARY_KINDS.map((kind) => (
                <th scope="col" key={kind} className={needs.offers[kind] > 0 ? 'num needed' : 'num'}>
                  {KIND_NAMES[kind]}
                </th>
              ))}
              <th scope="col" className={needs.adc > 0 ? 'num needed' : 'num'}>
                ADC
              </th>
            </tr>
          </thead>
          <tbody>
            {list?.rows.map((row) => (
              <tr key={row.ref} aria-current={row.ref === current ? 'true' : undefined} onClick={() => choose(row.ref)}>
                <th scope="row">
                  <button type="button" className="part-name mono">
                    {row.ref}
                  </button>
                  {row.custom && <span className="muted"> · hand-written</span>}
                  {row.ref === current && <span className="muted"> · current</span>}
                </th>
                {summaries || row.custom ? <PartCells summary={row.summary} needs={needs} /> : <td colSpan={SUMMARY_KINDS.length + 3} />}
              </tr>
            ))}
          </tbody>
        </table>
        {list && list.rows.length === 0 && (
          <div className="empty part-empty">{filtering ? 'No part offers all of this. Lower a number or clear a filter.' : `No part matches "${query}".`}</div>
        )}
      </div>

      <p className="small muted">
        Parts from ST pin data {PIN_DATA.tag}.
        {filtering ? ' Offering enough of each peripheral does not guarantee a fit: two buses can want the same pins. The checks on the board tab tell, once pins are assigned.' : ''}{' '}
        Changing the MCU keeps buses and devices; assignments the new part cannot carry show up as errors.
      </p>
    </Dialog>
  )
}
