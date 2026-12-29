'use strict';

// The CLI reads configs/*.toml and hands these values to the worker it starts.
const config = JSON.parse(process.env.LUMINA_WORKER_CONFIG);

module.exports = Object.freeze({
  home: config.facebookHome,
  composer: config.facebookComposer,
  maxPostUtf16: config.facebookPostUtf16,
});
