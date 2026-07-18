import { Router, route } from 'hedhop'

const router = new Router()
router.map(
    route('/').page('pages/home'),
    route('/async').page('pages/async'),
    route('/slow').page('pages/slow'),
    route('/unicode/:id').page('pages/unicode'),
    route('/alias').page('pages/alias'),
    route('/bare').page('pages/bare'),
    route('/redirect-ok').page('pages/redirect-ok'),
    route('/redirect-unsafe').page('pages/redirect-unsafe'),
    route('/redirect-backslash').page('pages/redirect-backslash'),
    route('/actions/:id').page('pages/actions'),
    route('/hang').page('pages/hang'),
    route('/plain-ts').page('pages/plain-ts'),
    route('/api/echo').page('pages/api/echo'),
)
router.notFound('pages/404')
export default router
