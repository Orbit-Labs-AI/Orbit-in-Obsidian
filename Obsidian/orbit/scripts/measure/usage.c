#include <libproc.h>
#include <mach/mach_time.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/resource.h>

int main(int argc, char **argv) {
    mach_timebase_info_data_t clock;
    if (argc < 2 || mach_timebase_info(&clock) != KERN_SUCCESS) return 1;
    double ms = (double)clock.numer / clock.denom / 1e6;
    uint64_t cpu = 0, children = 0, wakeups = 0, interrupts = 0, footprint = 0;
    for (int i = 1; i < argc; i++) {
        struct rusage_info_v4 u;
        if (proc_pid_rusage(atoi(argv[i]), RUSAGE_INFO_V4, (rusage_info_t *)&u)) return 1;
        cpu += u.ri_user_time + u.ri_system_time;
        children += u.ri_child_user_time + u.ri_child_system_time;
        wakeups += u.ri_pkg_idle_wkups + u.ri_child_pkg_idle_wkups;
        interrupts += u.ri_interrupt_wkups + u.ri_child_interrupt_wkups;
        footprint += u.ri_phys_footprint;
    }
    printf("{\"cpuMs\":%.3f,\"childMs\":%.3f,\"wakeups\":%llu,\"interrupts\":%llu,\"footprint\":%llu}\n",
           cpu * ms, children * ms, wakeups, interrupts, footprint);
    return 0;
}
