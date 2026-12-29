var fs = require('fs');
var gulp = require('gulp');
var $ = require('gulp-load-plugins')();

var browserify = require('browserify');
var watchify = require('watchify');
var jstify = require('jstify');

var htmlMinifierTerser = require('html-minifier-terser');
var sourcemaps = require('gulp-sourcemaps');
var source = require('vinyl-source-stream');
var buffer = require('vinyl-buffer');
var through2 = require('through2');

var babelify = require('babelify');
var browserSync = require('browser-sync');

var useref = require('gulp-useref');
var gulpif = require('gulp-if');
var minifyCss = require('gulp-clean-css');
var log = require('gulplog');
const terser = require('gulp-terser');

var workbox = require('workbox-build');

const HTML_MINIFY_OPTS = {
  collapseWhitespace: true,
  removeComments: true,
  processScripts: ['text/x-handlebars.template'],
  collapseInlineTagWhitespace: true,
  collapseBooleanAttributes: true,
  minifyJS: true
};

function minifyHtmlStream() {
  return through2.obj(function (file, enc, cb) {
    if (file.isNull()) return cb(null, file);
    if (file.isStream()) {
      return cb(new Error('minifyHtmlStream: streaming files are not supported'));
    }

    Promise.resolve(htmlMinifierTerser.minify(file.contents.toString('utf8'), HTML_MINIFY_OPTS))
      .then((minified) => {
        file.contents = Buffer.from(minified, 'utf8');
        cb(null, file);
      })
      .catch((err) => cb(err));
  });
}

function createBrowserifyTask({ entries, transforms, outputFile, destDir, watch }) {
  return function bundleTask() {
    let bundler = browserify({
      entries,
      debug: true,
      transform: transforms,
      ...(watch ? watchify.args : {})
    });

    if (watch) {
      bundler = watchify(bundler);
    }

    const rebundle = () =>
      bundler
        .bundle()
        .on('error', function (e) {
          log.error(e);
          if (watch && this.emit) {
            this.emit('end');
          }
        })
        .pipe(source(outputFile))
        .pipe(buffer())
        .pipe(sourcemaps.init({ loadMaps: true }))
        .pipe(terser())
        .on('error', function (e) {
          log.error(e);
          if (watch && this.emit) {
            this.emit('end');
          }
        })
        .pipe(sourcemaps.write('./'))
        .pipe(gulp.dest(destDir));

    if (watch) {
      bundler.on('update', rebundle);
      bundler.on('log', log.info);
    }

    return rebundle();
  };
}

// Bundle files with browserify
gulp.task(
  'browserify-crud-prod',
  createBrowserifyTask({
    entries: 'blog/static/js/main.js',
    transforms: [babelify, jstify],
    outputFile: 'app.min.js',
    destDir: './blog/static/js/prod/',
    watch: true
  })
);

gulp.task(
  'browserify-general',
  createBrowserifyTask({
    entries: 'blog/static/js/general.js',
    transforms: [jstify],
    outputFile: 'general.min.js',
    destDir: './blog/static/js/tmp/',
    watch: true
  })
);

gulp.task(
  'browserify-general-prod',
  createBrowserifyTask({
    entries: 'blog/static/js/general.js',
    transforms: [babelify, jstify],
    outputFile: 'general.min.js',
    destDir: './blog/static/js/prod/',
    watch: true
  })
);

// One-shot (non-watching) variants for CI / scripted builds
gulp.task(
  'build-crud-prod',
  createBrowserifyTask({
    entries: 'blog/static/js/main.js',
    transforms: [babelify, jstify],
    outputFile: 'app.min.js',
    destDir: './blog/static/js/prod/',
    watch: false
  })
);

gulp.task(
  'build-general-prod',
  createBrowserifyTask({
    entries: 'blog/static/js/general.js',
    transforms: [babelify, jstify],
    outputFile: 'general.min.js',
    destDir: './blog/static/js/prod/',
    watch: false
  })
);

gulp.task('html', function () {
  return gulp
    .src('blog/templates/base.html')
    .pipe(useref())
    .pipe(gulp.dest('blog/templates/rebase', { ext: '.html' }))
    .pipe(gulpif('*.css', minifyCss()))
    .pipe(gulp.dest('blog', { ext: '.css' }));
});

gulp.task('fonts', function () {
  return gulp
    .src([
      'blog/static/webfonts/*.woff',
      'blog/static/webfonts/*.woff2',
      'blog/static/webfonts/*.ttf'
    ])
    .pipe($.flatten())
    .pipe(gulp.dest('blog/static/fonts'));
});

gulp.task('minify-html', function () {
  return gulp
    .src(['blog/templates/*.html'])
    .pipe(minifyHtmlStream())
    .pipe(gulp.dest('blog/templates/production'));
});

gulp.task('minify-html-rebase', function () {
  return gulp
    .src(['blog/templates/rebase/base.html'])
    .pipe(minifyHtmlStream())
    .pipe(gulp.dest('blog/templates/production/rebase'));
});

gulp.task('generate-service-worker', async () => {
  const { warnings } = await workbox.generateSW({
    globDirectory: 'blog/static/js',
    globPatterns: ['prod/*min.js'],
    swDest: 'blog/static/js/sw.js',
    clientsClaim: true,
    templatedURLs: {
      '/': 'blog/templates/production/index.html'
    },
    runtimeCaching: [
      {
        urlPattern: '/api/*',
        handler: 'NetworkFirst',
        options: {
          networkTimeoutSeconds: 10,
          cacheName: 'my-api-cache',
          expiration: {
            maxEntries: 5,
            maxAgeSeconds: 60
          },
          backgroundSync: {
            name: 'my-queue-name',
            options: {
              maxRetentionTime: 60 * 60
            }
          },
          cacheableResponse: {
            statuses: [0, 200],
            headers: { 'x-test': 'true' }
          },
          broadcastUpdate: {
            channelName: 'my-update-channel'
          },
          fetchOptions: {
            mode: 'no-cors'
          },
          matchOptions: {
            ignoreSearch: true
          }
        }
      }
    ],
    skipWaiting: true
  });

  for (const warning of warnings) {
    console.warn(warning);
  }
  console.info('Service worker generation completed.');
});

gulp.task('browser-sync', function (done) {
  browserSync.init({
    open: 'external',
    proxy: '127.0.0.1:8100',
    port: 9082,
    host: '127.0.0.1',
    watch: true
  });
  done();

  browserSync
    .watch(['blog/templates/*.html', 'blog/**/*.css', 'blog/**/*.js'])
    .on('change', browserSync.reload);
});

gulp.task(
  'build-prod',
  gulp.series(
    gulp.parallel('build-crud-prod', 'build-general-prod'),
    'html',
    'fonts',
    'minify-html',
    'minify-html-rebase'
  )
);

gulp.task(
  'serve-prod',
  gulp.series(
    'browserify-crud-prod',
    'browserify-general-prod',
    'html',
    'fonts',
    'minify-html',
    'minify-html-rebase',
    'browser-sync'
  )
);