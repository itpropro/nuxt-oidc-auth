import { defineVueEslintConfig } from '@visorian/code-standards/eslint'

import oxlint from './oxlint.config.ts'

const config = defineVueEslintConfig({
  oxlint,
  // docs uses @nuxt/ui 4.10; enable once @nuxt/ui is upgraded to >=4.13.
  nuxtUI: false,
  singleWordComponents: [
    '**/app.vue',
    '**/error.vue',
    '**/layouts/**/*.vue',
    '**/pages/**/*.vue',
    '**/components/Secrets.vue',
  ],
})

export default config
