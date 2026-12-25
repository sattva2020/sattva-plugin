// Economy mode, the band row: one dim line above the prompt saying which model Sattva runs the session on (or why it
// could not switch). Text only, no buttons; state comes from economy.ts through $.state. While the plan's band is up,
// next.tsx draws the model under its title and only a failed switch gets a row here.
import type { Register } from 'claude-code'
import { bandShown, langOf } from './next.tsx'
import { strings } from './i18n.ts'

export const register: Register = (on) => {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const rest = await next(e)
    const { value: model = '' } = await $.state.get({ plugin: 'sattva', key: 'economyModel' })
    const { value: note = '' } = await $.state.get({ plugin: 'sattva', key: 'economyNote' })
    const { value: picker = '' } = await $.state.get({ plugin: 'sattva', key: 'economyPicker' })
    if (!model && !note) return rest
    if (!note && (await bandShown($, e.props))) return rest
    const { Box, Text } = $.ui.resolve(e)
    const t = strings(await langOf($))
    return (
      <Box flexDirection="column">
        <Text key="economy" dimColor={!note} color={note ? 'warning' : undefined} wrap="truncate-end">
          {note ? t.economyFail(note.replace(/^economy: /, '')) : t.economyNow(model, picker)}
        </Text>
        {rest ?? null}
      </Box>
    )
  })
}
