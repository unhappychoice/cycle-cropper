import Stream from "xstream";
import { InternalListener, MemoryStream } from "xstream";
import dropRepeats from "xstream/extra/dropRepeats";

export type MountedValue<T> = { value: T; isCurrent?: () => boolean } | undefined;
const mountedValues = Symbol("mountedValues");
type MountedStream<T> = Stream<T> & { [mountedValues]?: () => Stream<MountedValue<T>> };

// A listener can destroy the cropper while its mount is still being delivered.
const isCurrentMount = <T>(mounted: MountedValue<T>): mounted is NonNullable<MountedValue<T>> =>
    mounted !== undefined && (mounted.isCurrent?.() ?? true);

const isCurrentNotification = <T>(mounted: MountedValue<T>): boolean =>
    mounted === undefined || isCurrentMount(mounted);

const transformMounted = <T, U>(
    mounted$: Stream<MountedValue<T>>,
    transform: (mounted: NonNullable<MountedValue<T>>) => MountedValue<U>
): Stream<MountedValue<U>> =>
    mounted$
        .filter(isCurrentNotification)
        .map(mounted => ({ mounted, result: mounted === undefined ? undefined : transform(mounted) }))
        // User callbacks can remount before the previous projection or predicate returns.
        .filter(({ mounted }) => isCurrentNotification(mounted))
        .map(({ result }) => result)
        .remember();

export function createMountedStream<T>(mounted$: Stream<MountedValue<T>>, isDisposed: () => boolean): Stream<T>;
export function createMountedStream<T>(
    mounted$: Stream<MountedValue<T>>,
    isDisposed: () => boolean,
    StreamType: typeof MemoryStream
): MemoryStream<T>;
export function createMountedStream<T>(
    mounted$: Stream<MountedValue<T>>,
    isDisposed: () => boolean,
    StreamType: typeof Stream = Stream
): Stream<T> {
    let current: MountedValue<T>;
    let execution = 0;
    const stream: MountedStream<T> = new StreamType<T>({
        _start: () => mounted$._add(listener),
        _stop: () => {
            execution++;
            mounted$._remove(listener);
            current = undefined;
        }
    });
    const listener: InternalListener<MountedValue<T>> = {
        _n: mounted => {
            if (isDisposed() || !isCurrentNotification(mounted)) return;
            current = mounted;
            if (current === undefined) return;
            const activeExecution = execution;
            notifyMount(
                stream,
                current.value,
                () => execution !== activeExecution || isDisposed() || !isCurrentMount(mounted)
            );
        },
        _e: stream._e.bind(stream),
        _c: stream._c.bind(stream)
    };

    const initialTarget = stream["_target"];
    const target = () => (stream["_target"] === initialTarget ? null : stream["_target"]);
    const add = stream._add.bind(stream);
    stream._add = subscriber => {
        // The first listener receives the current state when the producer starts.
        const replay = target() ? undefined : current;
        add(subscriber);
        if (isCurrentMount(replay) && !isDisposed()) subscriber._n(replay.value);
    };

    const derive = <U>(values$: Stream<MountedValue<U>>, disposed = isDisposed): Stream<U> =>
        stream instanceof MemoryStream
            ? createMountedStream(values$, disposed, MemoryStream)
            : createMountedStream(values$, disposed);

    stream.map = project => {
        const source = target();
        if (source) return source.map(project);
        // Carry invalidation through maps without passing it to the projection.
        const mapped$ = transformMounted(mounted$, mounted =>
            isDisposed() ? undefined : { ...mounted, value: project(mounted.value) }
        );
        return derive(mapped$);
    };
    stream.filter = (predicate: (value: T) => boolean) => {
        const source = target();
        if (source) return source.filter(predicate);
        const filtered$ = transformMounted(mounted$, mounted =>
            !isDisposed() && predicate(mounted.value) ? mounted : undefined
        );
        return createMountedStream(filtered$, isDisposed);
    };
    // Replay the mount state so an unmount clears the remembered value.
    stream.remember = () =>
        target()?.remember() ??
        (stream instanceof MemoryStream ? stream : createMountedStream(mounted$.remember(), isDisposed, MemoryStream));
    // Values from different sources must retain their own disposal checks.
    const valuesWithLifecycle = () =>
        mounted$.map<MountedValue<T>>(mounted =>
            mounted === undefined
                ? undefined
                : { value: mounted.value, isCurrent: () => !isDisposed() && isCurrentMount(mounted) }
        );
    stream.startWith = value => {
        const source = target();
        if (source) return source.startWith(value);
        const initial = { value };
        const started$ = valuesWithLifecycle()
            // Keep the seed until the source delivers its first value.
            .fold<MountedValue<T>>(
                (latest, mounted) => (latest === initial && !isCurrentMount(mounted) ? initial : mounted),
                initial
            )
            .compose(dropRepeats((previous, current) => previous === initial && current === initial))
            .remember();
        // The seed is independent of the component lifecycle.
        return createMountedStream(started$, () => false, MemoryStream);
    };
    stream[mountedValues] = () => {
        const source = target();
        return source ? valuesOf(source) : valuesWithLifecycle();
    };
    stream.replaceError = replace =>
        target()?.replaceError(replace) ??
        derive(
            valuesWithLifecycle().replaceError(error => valuesOf(replace(error)).startWith(undefined)),
            () => false
        );
    stream.take = amount => target()?.take(amount) ?? derive(takeMounted(mounted$, amount));
    stream.drop = amount => target()?.drop(amount) ?? createMountedStream(dropMounted(mounted$, amount), isDisposed);
    stream.endWhen = other => target()?.endWhen(other) ?? derive(mounted$.endWhen(other));
    stream.debug = (labelOrSpy?: string | ((value: T) => void)) => {
        const spy = (value: T) => {
            if (typeof labelOrSpy === "function") labelOrSpy(value);
            else if (labelOrSpy) console.log(`${labelOrSpy}:`, value);
            else console.log(value);
        };
        const source = target();
        if (source) return source.debug(spy);
        return derive(
            mounted$
                .debug(mounted => {
                    if (isCurrentMount(mounted) && !isDisposed()) spy(mounted.value);
                })
                .filter(isCurrentNotification)
                .remember()
        );
    };
    return stream;
}

const valuesOf = <T>(stream: MountedStream<T>): Stream<MountedValue<T>> =>
    stream[mountedValues]?.() ?? stream.map<MountedValue<T>>(value => ({ value }));

const notifyMount = <T>(stream: Stream<T>, value: T, shouldStop: () => boolean): void => {
    // Like xstream, snapshot listeners before notifying them. A callback can invalidate the mount.
    const subscribers = stream["_ils"].slice();
    if (stream["_d"]) stream["_dl"]._n(value);
    for (const subscriber of subscribers) {
        if (shouldStop()) break;
        subscriber._n(value);
    }
};

const takeMounted = <T>(mounted$: Stream<MountedValue<T>>, amount: number): Stream<MountedValue<T>> => {
    if (amount <= 0) return Stream.empty();
    return countMounted(mounted$, index => {
        if (index + 1 === amount) return "last";
        return index + 1 < amount ? "emit" : "skip";
    });
};

const dropMounted = <T>(mounted$: Stream<MountedValue<T>>, amount: number): Stream<MountedValue<T>> =>
    countMounted(mounted$, index => (index >= amount ? "emit" : "skip"));

const countMounted = <T>(
    mounted$: Stream<MountedValue<T>>,
    decide: (index: number) => "skip" | "emit" | "last"
): Stream<MountedValue<T>> => {
    let listener: InternalListener<MountedValue<T>>;
    return Stream.createWithMemory<MountedValue<T>>({
        start: out => {
            let index = 0;
            listener = {
                _n: mounted => {
                    if (!isCurrentNotification(mounted)) return;
                    // Unmounts clear replay without consuming a mount.
                    if (mounted === undefined) return out.next(undefined);
                    const action = decide(index++);
                    if (action !== "skip") out.next(mounted);
                    if (action === "last") out.complete();
                },
                _e: out.error.bind(out),
                _c: out.complete.bind(out)
            };
            mounted$._add(listener);
        },
        stop: () => mounted$._remove(listener)
    });
};
