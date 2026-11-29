import { createServer } from 'node:http';
import mongoose from 'mongoose';
import { app } from '../../src/app.js';
import Order from '../../src/models/Order.js';

await mongoose.connect(process.env.MONGODB_URI);
await Order.init();
// Test-only failure point: the DB acknowledged the commit, but no controller
// continuation, socket effect, or HTTP success response has executed yet.
if (process.env.TEST_DIE_AFTER_COMMIT === 'true') {
  const startSession = mongoose.startSession.bind(mongoose);
  mongoose.startSession = async (...args) => {
    const session = await startSession(...args);
    const commit = session.commitTransaction.bind(session);
    session.commitTransaction = async (...commitArgs) => {
      await commit(...commitArgs);
      process.exit(77);
    };
    return session;
  };
}
const server = createServer(app);
server.listen(0, '127.0.0.1', () => process.send(server.address().port));
