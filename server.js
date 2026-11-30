const { app, pool } = require('./src/app');

const port = process.env.PORT || 3000;

if (require.main === module) {
  app.listen(port, () => {
    console.log(`SAI:DA is running at http://localhost:${port}`);
  });
}

module.exports = { app, pool };