class MicTapProcessor extends AudioWorkletProcessor {
constructor() {
super()
this.chunkCapacity = 2048
this.chunkFill = 0
this.staging = new Float32Array(this.chunkCapacity)
}
process(inputs) {
const channel = inputs[0] && inputs[0][0]
if (!channel) return true
let offset = 0
while (offset < channel.length) {
const take = Math.min(channel.length - offset, this.chunkCapacity - this.chunkFill)
this.staging.set(channel.subarray(offset, offset + take), this.chunkFill)
this.chunkFill += take
offset += take
if (this.chunkFill === this.chunkCapacity) {
this.port.postMessage(this.staging)
this.chunkFill = 0
}
}
return true
}
}
registerProcessor('mic-tap', MicTapProcessor)
