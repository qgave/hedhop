import { Router, route } from 'hedhop'

const router = new Router()

router.map(
  route('/').page('pages/home'),
  route('/about').page('pages/about'),
)

router.notFound('pages/404')

export default router
