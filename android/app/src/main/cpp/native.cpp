// Arranca o Node (libnode.so, nodejs-mobile) e envia o que ele escreve para o logcat (etiqueta "VanaNode").
#include <jni.h>
#include <android/log.h>
#include <pthread.h>
#include <unistd.h>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "node.h"

static int g_pipe[2];

static void *log_loop(void *) {
  std::string line;
  char buf[2048];
  ssize_t n;
  while ((n = read(g_pipe[0], buf, sizeof buf)) > 0) {
    for (ssize_t i = 0; i < n; i++) {
      if (buf[i] == '\n' || line.size() > 3500) {
        __android_log_write(ANDROID_LOG_INFO, "VanaNode", line.c_str());
        line.clear();
      }
      if (buf[i] != '\n') line += buf[i];
    }
  }
  return nullptr;
}

static void redirect_output() {
  if (pipe(g_pipe) != 0) return;
  dup2(g_pipe[1], STDOUT_FILENO);
  dup2(g_pipe[1], STDERR_FILENO);
  setvbuf(stdout, nullptr, _IOLBF, 0);
  setvbuf(stderr, nullptr, _IONBF, 0);
  pthread_t t;
  if (pthread_create(&t, nullptr, log_loop, nullptr) == 0) pthread_detach(t);
}

extern "C" JNIEXPORT jint JNICALL
Java_pt_desbravadores_vanalocal_ServerService_startNode(JNIEnv *env, jclass, jobjectArray args) {
  redirect_output();
  // O libuv exige os argumentos seguidos na memória.
  const jsize argc = env->GetArrayLength(args);
  std::vector<std::string> values;
  size_t total = 0;
  for (jsize i = 0; i < argc; i++) {
    auto s = static_cast<jstring>(env->GetObjectArrayElement(args, i));
    const char *c = env->GetStringUTFChars(s, nullptr);
    values.emplace_back(c);
    env->ReleaseStringUTFChars(s, c);
    total += values.back().size() + 1;
  }
  std::vector<char> memory(total);
  std::vector<char *> argv;
  char *p = memory.data();
  for (const auto &v : values) {
    memcpy(p, v.c_str(), v.size() + 1);
    argv.push_back(p);
    p += v.size() + 1;
  }
  argv.push_back(nullptr);
  return node::Start(static_cast<int>(argc), argv.data());
}
