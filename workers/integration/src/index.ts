import { Hono } from 'hono'
import metadataRoutes from './routes/metadata'
import codeRoutes from './routes/code'
import propertiesRoutes from './routes/properties'

const app = new Hono()

// Health check
app.get('/health', (c) => {
  return c.json({ status: 'ok', worker: 'integration' })
})

// Integration routes
app.route('/', metadataRoutes)
app.route('/', codeRoutes)
app.route('/', propertiesRoutes)

export default app
