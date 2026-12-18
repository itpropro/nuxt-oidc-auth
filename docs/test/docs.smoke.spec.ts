import { expect, test as base } from '@playwright/test'

const articleImage = /^https:\/\/nuxtoidc\.cloud\/_og\//u
const logtoOption = /^LogtoLogto provider/u

const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const errors: string[] = []

    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`console: ${message.text()}`)
      }
    })
    page.on('pageerror', (error) => errors.push(`page: ${error.message}`))
    page.on('requestfailed', (request) => {
      if (new URL(request.url()).origin === baseURL) {
        errors.push(
          `request: ${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`,
        )
      }
    })
    page.on('response', (response) => {
      if (new URL(response.url()).origin === baseURL && response.status() >= 400) {
        errors.push(`response: ${response.status()} ${response.url()}`)
      }
    })

    await use(page)
    expect(errors, errors.join('\n')).toEqual([])
  },
})

const routes = [
  { path: '/', heading: 'Nuxt OIDC Auth' },
  { path: '/configuration', heading: 'Configuration reference' },
  { path: '/getting-started/security', heading: 'Security' },
  { path: '/provider/logto', heading: 'Logto' },
]

for (const route of routes) {
  test(`direct visit and social preview for ${route.path}`, async ({ page }) => {
    const response = await page.goto(route.path)
    if (response === null || !response.ok()) {
      throw new Error(`${route.path} returned ${response?.status()}`)
    }
    await expect(page.getByRole('heading', { level: 1 })).toContainText(route.heading)

    // Crawlers read the original HTML. Decode its image from this build, not the live site.
    const preview = await page.evaluate(
      async (html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html')
        const url = new URL(
          doc.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content ?? '',
        )
        const image = new Image()
        image.src = url.pathname
        await image.decode()
        return {
          url: url.href,
          twitter: doc.querySelector<HTMLMetaElement>('meta[name="twitter:image"]')?.content,
          width: image.naturalWidth,
          height: image.naturalHeight,
        }
      },
      await response.text(),
    )
    if (route.path !== '/') {
      expect(preview.url).toMatch(articleImage)
    }
    expect(preview.twitter).toBe(preview.url)
    expect(preview).toMatchObject({ width: 1200, height: 600 })
  })
}

test('the published site excludes the retired logo', async ({ request }) => {
  const logo = await request.get('/content/nuxt-oidc-auth.png')
  expect(logo.status()).toBe(404)
})

test('search and sidebar navigation update the current article', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Search…' }).first().click()
  await page.getByRole('textbox', { name: 'Type a command or search…' }).fill('Logto')
  await page.getByRole('option', { name: logtoOption }).click()
  await expect(page).toHaveURL('/provider/logto')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Logto')

  await page.getByRole('link', { name: 'Configuration reference', exact: true }).first().click()
  await expect(page).toHaveURL('/configuration')
  await page.getByRole('link', { name: 'Security', exact: true }).first().click()
  await expect(page).toHaveURL('/getting-started/security')

  const changelogLink = page.getByRole('link', { name: 'Changelog', exact: true }).first()
  await expect(changelogLink).toHaveAttribute(
    'href',
    'https://github.com/itpropro/nuxt-oidc-auth/blob/main/CHANGELOG.md',
  )
  await expect(changelogLink).toHaveAttribute('target', '_blank')
})

test('image popups close and reopen through their controls', async ({ page }) => {
  await page.goto('/provider/auth0')
  const imageButton = page.getByRole('button').filter({
    has: page.getByRole('img', { name: 'Auth0 grant config', exact: true }),
  })
  const closeButton = page.getByRole('button', { name: 'Close', exact: true })

  await imageButton.click()
  await expect(closeButton).toBeVisible()
  await closeButton.click()
  await expect(closeButton).toBeHidden()

  await imageButton.click()
  await expect(closeButton).toBeVisible()
  await page.locator('[popover]:popover-open').click({ position: { x: 5, y: 5 } })
  await expect(closeButton).toBeHidden()
})
