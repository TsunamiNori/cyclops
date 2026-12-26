/* Ending by itself. A browser that was started for one page must not outlive whoever asked for the
 * page, and must not take all the memory of the machine: V8 has a limit for its own objects, but
 * pictures, long texts and the tree lie outside of it. */
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach/mach.h>
#else
#include <fcntl.h>
#endif

enum { TOO_LARGE = 6, ALONE = 7 }; /* how the process ends, see `src/api.blood` */
static uint64_t most; static int parent;

/* What the process takes, 0 if nobody says. */
static uint64_t taken(void) {
#ifdef __APPLE__
  task_vm_info_data_t info; mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  return task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&info, &count) == KERN_SUCCESS ? info.phys_footprint : 0;
#else
  static int file = -1; char text[128]; unsigned long all, here;
  if (file < 0) file = open("/proc/self/statm", O_RDONLY | O_CLOEXEC);
  ssize_t n = pread(file, text, sizeof text - 1, 0); if (n <= 0) return 0;
  text[n] = 0;
  return sscanf(text, "%lu %lu", &all, &here) == 2 ? (uint64_t)here * (uint64_t)sysconf(_SC_PAGESIZE) : 0;
#endif
}
static void *mind(void *none) {
  for (;;) {
    if (parent && getppid() != parent) _exit(ALONE);
    if (most && taken() > most) {
      static const char WHY[] = "cyclops: the page takes more memory than it may\n";
      ssize_t n = write(2, WHY, sizeof WHY - 1); (void)n;
      _exit(TOO_LARGE);
    }
    nanosleep(&(struct timespec){ 0, 20000000 }, 0);
  }
  return none;
}
/* From now on the process ends when it takes more than `bytes`, or when `pid` is not its parent any
 * more; 0 for neither. To be called behind the fence: on Linux it wants to be the only thread. */
void cyv8_mind(uint64_t bytes, uint64_t pid) {
  pthread_t t; most = bytes; parent = (int)pid;
  if ((most || parent) && !pthread_create(&t, 0, mind, 0)) pthread_detach(t);
}
