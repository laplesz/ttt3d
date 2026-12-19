// Розв'язувач 3x3x3 з лімітом фігур N (0 = без ліміту), опційно «мертвий» центр або центр,
// закритий перші K півходів. Iterative deepening: чи є в першого гравця ПРИМУСОВИЙ виграш за D півходів.
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <time.h>
typedef uint32_t M;
static int NL; static M L[64]; static M lo[27][16]; static int nlo[27];
static int N, DEAD, LOCK;
static int idx(int x,int y,int z){return x+3*y+9*z;}
static void gen(void){NL=0;memset(nlo,0,sizeof nlo);
 for(int dx=-1;dx<=1;dx++)for(int dy=-1;dy<=1;dy++)for(int dz=-1;dz<=1;dz++){if(!dx&&!dy&&!dz)continue;
 for(int x=0;x<3;x++)for(int y=0;y<3;y++)for(int z=0;z<3;z++){M m=0;int ok=1;for(int k=0;k<3;k++){int a=x+dx*k,b=y+dy*k,c=z+dz*k;if(a<0||a>2||b<0||b>2||c<0||c>2){ok=0;break;}m|=1u<<idx(a,b,c);}
 if(!ok||(DEAD&&(m>>13&1)))continue;int d=0;for(int i=0;i<NL;i++)if(L[i]==m)d=1;if(!d)L[NL++]=m;}}
 for(int i=0;i<NL;i++)for(int c=0;c<27;c++)if(L[i]>>c&1)lo[c][nlo[c]++]=L[i];}
typedef struct{int8_t q[2][27];int8_t n[2];int ply;} S;
static inline M mk(const S*s,int p){M m=0;for(int i=0;i<s->n[p];i++)m|=1u<<s->q[p][i];return m;}
static inline int wins_at(M me,int c){for(int i=0;i<nlo[c];i++)if((me&lo[c][i])==lo[c][i])return 1;return 0;}
// хід гравця p у клітинку c; повертає 1, якщо після нього p виграв
static inline int play(S*s,int p,int c){
  if(N&&s->n[p]==N){memmove(s->q[p],s->q[p]+1,N-1);s->n[p]--;}
  s->q[p][s->n[p]++]=c; s->ply++;
  return wins_at(mk(s,p),c);
}
static inline M legal(const S*s){M occ=mk(s,0)|mk(s,1); if(DEAD||s->ply<LOCK)occ|=1u<<13; return ((1u<<27)-1)&~occ;}
// чи може гравець p виграти одним ходом
static inline int can_win_now(const S*s,int p){M av=legal(s);for(int c=0;c<27;c++)if(av>>c&1){S t=*s;if(play(&t,p,c))return 1;}return 0;}
#define TB 26
#define TS (1u<<TB)
static uint64_t*tk; static int8_t*tv,*td; static long long nodes;
static uint64_t key(const S*s,int p){uint64_t h=1469598103934665603ull^(uint64_t)p^((uint64_t)(s->ply<LOCK?s->ply+1:0)<<1);
 for(int a=0;a<2;a++){h=(h^(s->n[a]+7))*1099511628211ull;for(int i=0;i<s->n[a];i++)h=(h^(uint64_t)(s->q[a][i]+1+a*32))*1099511628211ull;}
 if(!N){/* без ліміту порядок неважливий — ключ за масками */ h=((uint64_t)mk(s,0)<<27|mk(s,1))*2+p; h=h*1099511628211ull^(uint64_t)(s->ply<LOCK?s->ply+1:0);}
 return h|1;}
// +1: той, хто ходить (p), виграє примусово не пізніше ніж за d півходів; -1: програє; 0: невідомо в межах d
static int srch(S*s,int p,int d){
 nodes++;
 if(d<=0)return 0;
 M av=legal(s); if(!av)return 0;
 // негайний виграш
 for(int c=0;c<27;c++)if(av>>c&1){S t=*s;if(play(&t,p,c))return 1;}
 if(d==1)return 0;
 uint64_t k=key(s,p);uint32_t h=(uint32_t)((k*0x9E3779B97F4A7C15ull)>>(64-TB));
 for(int t=0;t<32;t++){uint32_t j=(h+t)&(TS-1);if(!tk[j])break;if(tk[j]==k){int v=tv[j];if((v!=0&&td[j]<=d)||(v==0&&td[j]>=d))return v;break;}}
 int best=-1; int any=0;
 for(int c=0;c<27;c++){if(!(av>>c&1))continue;
   S t=*s; play(&t,p,c);
   // якщо суперник після цього виграє одним ходом — хід програшний, далі не рахуємо
   int v; if(can_win_now(&t,p^1)) v=-1; else v=-srch(&t,p^1,d-1);
   any=1; if(v>best)best=v; if(best==1)break;}
 if(!any)best=0;
 uint32_t j=h;for(int t=0;t<32;t++){j=(h+t)&(TS-1);if(!tk[j]||tk[j]==k)break;}
 tk[j]=k;tv[j]=best;td[j]=d;return best;}
int main(int argc,char**argv){
 N=atoi(argv[1]);DEAD=atoi(argv[2]);LOCK=atoi(argv[3]);int maxD=atoi(argv[4]);double tl=atof(argv[5]);
 gen(); tk=calloc(TS,8);tv=calloc(TS,1);td=calloc(TS,1);
 clock_t t0=clock(); int found=0;
 for(int D=1;D<=maxD;D+=2){ /* виграш першого завжди на непарному півході */
   S s;memset(&s,0,sizeof s);int v=srch(&s,0,D);
   double sec=(double)(clock()-t0)/CLOCKS_PER_SEC;
   if(v==1){printf("N=%d dead=%d lock=%d: ПЕРШИЙ виграє примусово за %d півходів (%.1fs)\n",N,DEAD,LOCK,D,sec);found=1;break;}
   if(v==-1){printf("N=%d dead=%d lock=%d: ДРУГИЙ виграє примусово за %d півходів\n",N,DEAD,LOCK,D);found=1;break;}
   if(sec>tl){printf("N=%d dead=%d lock=%d: примусового виграшу немає щонайменше до %d півходів (час вийшов)\n",N,DEAD,LOCK,D);found=1;break;}
 }
 if(!found)printf("N=%d dead=%d lock=%d: примусового виграшу немає щонайменше до %d півходів\n",N,DEAD,LOCK,maxD);
}
