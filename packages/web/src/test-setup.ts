import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

/**
 * Unmounts between tests.
 *
 * `@testing-library/react` registers this itself only when the test framework exposes
 * global `afterEach`, and this repository runs Vitest WITHOUT globals — so without this
 * file every render stays in `document.body` and `screen` queries see the previous test's
 * DOM. It shows up as "found multiple elements", which reads like a component bug and is
 * not one; worse, a test can pass by finding an element an EARLIER test rendered.
 */
afterEach(cleanup)
