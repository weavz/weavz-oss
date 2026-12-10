// Test setup - configure environment variables before tests run
process.env.ENCRYPTION_KEY ||= '12345678901234567890123456789012'
process.env.DATABASE_URL ||= 'postgres://postgres:postgres@localhost:5433/weavz_test'
process.env.REDIS_URL ||= 'redis://localhost:6380'
process.env.PUBLIC_URL ||= 'http://localhost:3000'
process.env.SERVICE_KEY ||= 'test-service-key-12345'
